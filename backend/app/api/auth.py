import re
import hmac
import logging
import secrets
from fastapi import BackgroundTasks
from ..services import mailer
from io import BytesIO
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from ..core import config
from ..core.db import connection, one, audit
from ..core.security import current_user, hash_password, verify_password, issue_session, public_user, token_hash

router = APIRouter()


class StrictBody(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


def valid_password(value):
    if len(value) < 10 or len(value) > 128 or not re.search(r'[A-Za-z]', value) or not re.search(r'\d', value):
        raise ValueError('Mật khẩu cần 10–128 ký tự, gồm chữ và số')
    return value


class RegistrationEmail(StrictBody):
    email: EmailStr


class RegisterBody(StrictBody):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=200)
    password: str
    _password = field_validator('password')(valid_password)


class VerifiedRegisterBody(RegisterBody):
    otp: str = Field(pattern=r'^[0-9]{6}$')


class LoginBody(StrictBody):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


def check_origin(request: Request):
    origin = request.headers.get('origin')
    if origin and origin not in config.ALLOWED_ORIGINS:
        raise HTTPException(403, 'Nguồn yêu cầu không hợp lệ')
    if request.headers.get('sec-fetch-site') == 'cross-site':
        raise HTTPException(403, 'Yêu cầu xác thực khác trang không được phép')


def set_refresh(response, token):
    response.set_cookie('refresh_token', token, max_age=7*86400, httponly=True,
                        secure=config.COOKIE_SECURE, samesite='lax', path='/api/auth')


def registration_digest(email, code):
    data = f"register:{config.ORGANIZATION_ID}:{email}:{code}".encode()
    return hmac.digest(config.JWT_SECRET.encode(), data, "sha256").hex()


@router.post('/auth/register/otp', status_code=202)
def registration_otp(body: RegistrationEmail, request: Request):
    check_origin(request)
    email = str(body.email).lower()
    code = f"{secrets.randbelow(1000000):06d}"
    with connection() as conn:
        if one(conn, "SELECT 1 FROM app_user WHERE email=%s", (email,)):
            raise HTTPException(409, 'Email đã được đăng ký')
        if not mailer.configured():
            raise HTTPException(503, 'Hệ thống chưa cấu hình gửi email.')
        issued = one(conn, """INSERT INTO email_challenge AS c
            (organization_id,email,purpose,code_hash,expires_at,last_sent_at,sent_count,delivery_id)
            VALUES (%s,%s,'REGISTER',%s,now()+interval '5 minutes',now(),1,gen_random_uuid())
            ON CONFLICT (organization_id,email,purpose) DO UPDATE SET
                code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,delivery_id=EXCLUDED.delivery_id,
                last_sent_at=now(),failed_attempts=0,consumed_at=NULL,
                sent_count=CASE WHEN c.window_started_at<=now()-interval '1 hour' THEN 1 ELSE c.sent_count+1 END,
                window_started_at=CASE WHEN c.window_started_at<=now()-interval '1 hour' THEN now() ELSE c.window_started_at END
            WHERE (c.last_sent_at IS NULL OR c.last_sent_at<=now()-interval '60 seconds')
              AND (c.sent_count<5 OR c.window_started_at<=now()-interval '1 hour')
            RETURNING delivery_id""", (config.ORGANIZATION_ID, email, registration_digest(email, code)))
        if not issued:
            raise HTTPException(429, 'Vui lòng chờ 60 giây giữa hai lần gửi. Tối đa 5 mã mỗi giờ.')
    try:
        mailer.send(email, "Xác nhận đăng ký",
                    f"Mã xác nhận đăng ký Thanh Âm là {code}. Mã dùng một lần trong 5 phút. "
                    "Không chia sẻ mã. Nếu bạn không đăng ký, hãy bỏ qua thư này.",
                    mailer.otp_html(code, "Xác nhận đăng ký", "hoàn tất đăng ký tài khoản"))
    except Exception as exc:
        logging.getLogger(__name__).warning("Registration email failed (%s)", type(exc).__name__)
        with connection() as conn:
            conn.execute("""UPDATE email_challenge SET code_hash=NULL,expires_at=NULL
                WHERE delivery_id=%s AND purpose='REGISTER'""", (issued['delivery_id'],))
        raise HTTPException(503, 'Không gửi được email. Vui lòng thử lại sau 60 giây.') from None
    return {'ok': True}


@router.post('/auth/register', status_code=201)
def register(body: VerifiedRegisterBody, request: Request):
    from psycopg.errors import UniqueViolation
    check_origin(request)
    email = str(body.email).lower()
    try:
        with connection() as conn:
            challenge = one(conn, """UPDATE email_challenge SET failed_attempts=failed_attempts+1
                WHERE organization_id=%s AND email=%s AND purpose='REGISTER'
                  AND consumed_at IS NULL AND expires_at>now() AND failed_attempts<5
                RETURNING challenge_id,code_hash""", (config.ORGANIZATION_ID, email))
            if challenge and hmac.compare_digest(challenge['code_hash'], registration_digest(email, body.otp)):
                user = one(conn, """INSERT INTO app_user(organization_id,email,full_name,password_hash,user_role_code)
                    VALUES (%s,%s,%s,%s,'MEMBER') RETURNING *""",
                    (config.ORGANIZATION_ID, email, body.full_name, hash_password(body.password)))
                conn.execute("""UPDATE email_challenge SET consumed_at=now(),code_hash=NULL,failed_attempts=0
                    WHERE challenge_id=%s""", (challenge['challenge_id'],))
                audit(conn, user['user_id'], 'REGISTER', 'user', user['user_id'])
                return public_user(user)
    except UniqueViolation:
        raise HTTPException(409, 'Email đã được đăng ký') from None
    # Commit failed attempts before returning the error.
    raise HTTPException(400, 'Mã OTP không đúng, đã hết hạn hoặc đã hết lượt thử. Hãy yêu cầu mã mới.')


@router.post('/auth/login')
def login(body: LoginBody, response: Response, request: Request):
    check_origin(request)
    with connection() as conn:
        user = one(conn, 'SELECT * FROM app_user WHERE email=%s FOR UPDATE', (str(body.email).lower(),))
        # Constant-cost verification also for an unknown email.
        password_hash = user['password_hash'] if user else hash_password('dummy-password-123')
        if not verify_password(body.password, password_hash) or not user or not user['is_active']:
            raise HTTPException(401, 'Email hoặc mật khẩu không đúng, hoặc tài khoản đã khóa')
        result, refresh = issue_session(conn, user)
        audit(conn, user['user_id'], 'LOGIN', 'user', user['user_id'])
        set_refresh(response, refresh)
        return result


@router.post('/auth/refresh')
def refresh(request: Request, response: Response):
    check_origin(request)
    raw = request.cookies.get('refresh_token', '')
    with connection() as conn:
        candidate=one(conn,'SELECT user_id FROM refresh_token WHERE token_hash=%s',(token_hash(raw),))
        if not candidate:raise HTTPException(401,'Phiên đăng nhập đã hết hạn')
        # All issuance and revocation locks the account before touching any token row.
        user=one(conn,'SELECT * FROM app_user WHERE user_id=%s FOR UPDATE',(candidate['user_id'],))
        row = one(conn, '''SELECT * FROM refresh_token
            WHERE token_hash=%s AND revoked_at IS NULL AND expires_at>now() FOR UPDATE''', (token_hash(raw),))
        if not row or not user or not user['is_active']:
            raise HTTPException(401, 'Phiên đăng nhập đã hết hạn')
        conn.execute('UPDATE refresh_token SET revoked_at=GREATEST(now(),created_at) WHERE refresh_token_id=%s', (row['refresh_token_id'],))
        result, replacement = issue_session(conn, user,row['session_family_id'])
        set_refresh(response, replacement)
        return result


@router.post('/auth/logout')
def logout(request: Request, response: Response, user=Depends(current_user)):
    check_origin(request)
    with connection() as conn:
        conn.execute('SELECT user_id FROM app_user WHERE user_id=%s FOR UPDATE',(user['user_id'],))
        conn.execute('''UPDATE refresh_token SET revoked_at=GREATEST(now(),created_at) WHERE session_family_id=(
            SELECT session_family_id FROM refresh_token WHERE refresh_token_id=%s AND user_id=%s) AND revoked_at IS NULL''', (user['session_id'],user['user_id']))
    response.delete_cookie('refresh_token', path='/api/auth', secure=config.COOKIE_SECURE, httponly=True, samesite='lax')
    return {'ok': True}


@router.get('/auth/me')
def me(user=Depends(current_user)):
    return public_user(user)


class ProfileBody(StrictBody):
    full_name: str = Field(min_length=1, max_length=200)


@router.patch('/users/me')
def profile(body: ProfileBody, user=Depends(current_user)):
    with connection() as conn:
        return public_user(one(conn, 'UPDATE app_user SET full_name=%s WHERE user_id=%s RETURNING *', (body.full_name, user['user_id'])), conn)


@router.get('/users/me/avatar', responses={200: {'content': {'image/png': {}}}, 204: {'description': 'Chưa có ảnh đại diện'}})
def get_avatar(user=Depends(current_user)):
    with connection() as conn:
        row = one(conn, 'SELECT image FROM user_avatar WHERE user_id=%s', (user['user_id'],))
    headers = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}
    if row is None:
        return Response(status_code=204, headers=headers)
    return Response(row['image'], media_type='image/png', headers=headers)


@router.put('/users/me/avatar', status_code=204)
def update_avatar(file: UploadFile = File(...), user=Depends(current_user)):
    limit = 5 * 1024 * 1024
    raw = file.file.read(limit + 1)
    if len(raw) > limit:
        raise HTTPException(413, 'Ảnh đại diện phải có dung lượng tối đa 5 MB.')
    try:
        with Image.open(BytesIO(raw), formats=['JPEG', 'PNG', 'WEBP']) as original:
            if original.width * original.height > 16_000_000:
                raise HTTPException(422, 'Ảnh đại diện không được vượt quá 16 megapixel.')
            image = ImageOps.exif_transpose(original)
            image.thumbnail((256, 256))
            # A fresh image strips EXIF and other metadata supplied by the upload.
            thumbnail = Image.new('RGBA', image.size)
            thumbnail.paste(image.convert('RGBA'))
            output = BytesIO()
            thumbnail.save(output, 'PNG', optimize=True)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError):
        raise HTTPException(422, 'Chọn ảnh JPEG, PNG hoặc WebP hợp lệ.') from None
    with connection() as conn:
        conn.execute('''INSERT INTO user_avatar (user_id, organization_id, image) VALUES (%s,%s,%s)
                        ON CONFLICT (user_id) DO UPDATE SET image=EXCLUDED.image''',
                     (user['user_id'], user['organization_id'], output.getvalue()))
        audit(conn, user['user_id'], 'PROFILE_AVATAR_UPDATE', 'user', user['user_id'])
    return Response(status_code=204)


class PasswordBody(StrictBody):
    current_password: str = Field(max_length=128)
    new_password: str
    _password = field_validator('new_password')(valid_password)


@router.patch('/users/me/password')
def password(body: PasswordBody, user=Depends(current_user)):
    with connection() as conn:
        fresh=one(conn,'SELECT * FROM app_user WHERE user_id=%s FOR UPDATE',(user['user_id'],))
        if not fresh or not fresh['is_active'] or not verify_password(body.current_password,fresh['password_hash']):
            raise HTTPException(400, 'Mật khẩu hiện tại không đúng')
        conn.execute('UPDATE app_user SET password_hash=%s WHERE user_id=%s', (hash_password(body.new_password), user['user_id']))
        conn.execute('UPDATE refresh_token SET revoked_at=GREATEST(now(),created_at) WHERE user_id=%s AND revoked_at IS NULL', (user['user_id'],))
        audit(conn, user['user_id'], 'PASSWORD_CHANGE', 'user', user['user_id'])
    return {'ok': True}


class ForgotBody(StrictBody):
    email: EmailStr


class ResetBody(ForgotBody):
    otp: str = Field(pattern=r'^[0-9]{6}$')
    new_password: str
    _password = field_validator('new_password')(valid_password)


def reset_digest(user, code):
    binding = f"reset:{user['user_id']}:{user['password_hash']}:{code}"
    return hmac.digest(config.JWT_SECRET.encode(), binding.encode(), "sha256").hex()


def issue_reset(email):
    code = f"{secrets.randbelow(1000000):06d}"
    with connection() as conn:
        user = one(conn, 'SELECT * FROM app_user WHERE email=%s AND is_active FOR UPDATE', (email,))
        if not user:
            return
        issued = one(conn, """INSERT INTO password_reset(user_id,digest) VALUES (%s,%s)
            ON CONFLICT(user_id) DO UPDATE SET digest=EXCLUDED.digest,issued_at=now(),attempts=0,
              requests=CASE WHEN password_reset.window_start <= now()-interval '1 hour'
                            THEN 1 ELSE password_reset.requests+1 END,
              window_start=CASE WHEN password_reset.window_start <= now()-interval '1 hour'
                                THEN now() ELSE password_reset.window_start END
            WHERE password_reset.issued_at <= now()-interval '60 seconds'
              AND (password_reset.requests < 5 OR password_reset.window_start <= now()-interval '1 hour')
            RETURNING user_id""", (user['user_id'], reset_digest(user, code)))
    if issued:
        try:
            mailer.send(email, "Mã đặt lại mật khẩu",
                f"Mã OTP của bạn là {code}. Mã có hiệu lực trong 5 phút và chỉ dùng một lần.\n\n"
                "Không chia sẻ mã này với bất kỳ ai. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua thư này.",
                mailer.reset_html(code))
        except Exception as exc:
            logging.getLogger(__name__).warning("OTP delivery failed (%s)", type(exc).__name__)


@router.post('/auth/forgot-password', status_code=202)
def forgot_password(body: ForgotBody, request: Request, background: BackgroundTasks):
    check_origin(request)
    if not mailer.configured():
        raise HTTPException(503, 'Hệ thống chưa cấu hình gửi email. Vui lòng liên hệ quản trị viên.')
    background.add_task(issue_reset, str(body.email).lower())
    return {'ok': True}


@router.post('/auth/reset-password')
def reset_password(body: ResetBody, request: Request):
    check_origin(request)
    with connection() as conn:
        user = one(conn, 'SELECT * FROM app_user WHERE email=%s AND is_active FOR UPDATE',
                   (str(body.email).lower(),))
        token = user and one(conn, """UPDATE password_reset SET attempts=attempts+1
            WHERE user_id=%s AND attempts<5 AND issued_at>now()-interval '5 minutes'
            RETURNING digest""", (user['user_id'],))
        if token and hmac.compare_digest(token['digest'], reset_digest(user, body.otp)):
            uid = user['user_id']
            conn.execute('UPDATE app_user SET password_hash=%s WHERE user_id=%s',
                         (hash_password(body.new_password), uid))
            conn.execute('DELETE FROM password_reset WHERE user_id=%s', (uid,))
            conn.execute("""UPDATE refresh_token SET revoked_at=GREATEST(now(),created_at)
                            WHERE user_id=%s AND revoked_at IS NULL""", (uid,))
            audit(conn, uid, 'PASSWORD_RESET', 'user', uid)
            return {'ok': True}
    # Commit failed attempts before returning an error.
    raise HTTPException(400, 'Mã OTP không đúng hoặc đã hết hạn. Hãy kiểm tra mã hoặc yêu cầu mã mới.')
