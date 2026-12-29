"""Gmail transport and delivery of committed, user-scoped notifications."""
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

from ..core.access import visible_project_ids
from ..core.db import connection, one

log = logging.getLogger(__name__)
SENDER = os.getenv("GMAIL_SENDER", "thanhamnhom4@gmail.com").strip()
PASSWORD = "".join(os.getenv("GMAIL_APP_PASSWORD", "").split())


def configured():
    return bool(SENDER and PASSWORD)


def _waveform():
    # Decorative only. Keep the OTP independent of graphics and remote assets.
    heights = (6, 10, 18, 12, 24, 36, 16, 8, 14, 28, 48, 66, 40, 54, 32, 16,
               24, 10, 6, 12, 22, 42, 62, 36, 78, 58, 28, 40, 22, 12, 8, 16,
               32, 48, 26, 54, 38, 16, 22, 12, 6, 10, 18, 10, 6)
    bars = []
    for i, height in enumerate(heights):
        color = "#76efd5" if i < 24 else "#b2a0ff"
        if i == 24:
            color = "#ffbc86"
        bars.append(
            f'<td align="center" valign="middle" style="width:2.22%">'
            f'<div style="width:58%;height:{height}px;background-color:{color};'
            'border-radius:8px;font-size:0;line-height:0">&nbsp;</div></td>'
        )
    return "".join(bars)


def reset_html(code):
    return otp_html(code, "Đặt lại mật khẩu", "tạo mật khẩu mới")


def otp_html(code, title, purpose):
    return f"""<!doctype html>
<html lang="vi"><head><meta charset=utf-8><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background-color:#efeff8;font-family:Arial,sans-serif;color:#1d1c38">
<div style="display:none;max-height:0;overflow:hidden">Mã xác thực Thanh Âm có hiệu lực trong 5 phút.</div>
<div style="padding:28px 10px;background-color:#efeff8">
<div style="max-width:520px;margin:0 auto;background-color:#ffffff;border-radius:24px">
<div style="background-color:#191936;background-image:linear-gradient(120deg,#101e33,#302359);border-radius:24px 24px 0 0;padding:23px 7% 26px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td style="color:#ffffff;font:bold 22px Arial,sans-serif">Thanh <span style="color:#76efd5">Âm</span></td>
<td align="right" style="color:#d4cef8;font:12px Arial,sans-serif">Bảo mật tài khoản</td>
</tr></table>
<table role="presentation" aria-hidden="true" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0">
<tr>{_waveform()}</tr></table>
<h1 style="margin:0;color:#ffffff;font:bold 26px/1.25 Arial,sans-serif;letter-spacing:-.6px">{title}</h1>
<p style="margin:9px 0 0;color:#e2dff8;font:15px/1.55 Arial,sans-serif">Nhập mã dưới đây trên Thanh Âm để {purpose}.</p>
</div>
<div style="padding:25px 8px;text-align:center">
<div style="color:#65549a;font:bold 11px Arial,sans-serif;letter-spacing:2px">MÃ XÁC THỰC</div>
<div dir="ltr" style="color:#201941;font:bold 42px/1.5 'Courier New',monospace;letter-spacing:5px;padding-left:5px;white-space:nowrap">{code}</div>
<div style="margin-top:6px;font:13px/2 Arial,sans-serif;color:#514969">
<span style="padding:6px 11px;border-radius:16px;background-color:#d5faef;color:#124f44">Hiệu lực <b>5 phút</b></span>
&nbsp; Dùng một lần</div>
</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td width="12" height="24" style="background-color:#efeff8;border-radius:0 12px 12px 0"></td>
<td><div style="border-top:2px dashed #ddd9ed;font-size:0;line-height:0"></div></td>
<td width="12" style="background-color:#efeff8;border-radius:12px 0 0 12px"></td>
</tr></table>
<div style="padding:12px 7% 26px;font:14px/1.6 Arial,sans-serif;color:#57536b">
<b style="color:#282143">Hãy giữ mã này cho riêng bạn.</b><br>
Thanh Âm sẽ không yêu cầu bạn đọc hoặc gửi lại mã. Nếu bạn không yêu cầu {purpose}, hãy bỏ qua email này.
</div></div></div></body></html>"""


def send(recipient, subject, body, html=None):
    if not configured():
        raise RuntimeError("Gmail SMTP is not configured")
    message = EmailMessage()
    message["From"] = f"Thanh Âm <{SENDER}>"
    message["To"] = recipient
    message["Subject"] = f"Thanh Âm · {subject}"
    message.set_content(body)
    if html:
        message.add_alternative(html, subtype="html")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=12, context=ssl.create_default_context()) as smtp:
        smtp.login(SENDER, PASSWORD)
        smtp.send_message(message)


def deliver_one():
    with connection() as conn:
        row = one(conn, """SELECT n.notification_id,n.created_at,n.title,n.project_id,
                n.mail_attempts,u.user_id,u.email,u.is_active,n.mail_due
            FROM notification n JOIN app_user u USING(user_id)
            WHERE n.mail_due <= now()
            ORDER BY n.mail_due LIMIT 1 FOR UPDATE OF n SKIP LOCKED""")
        if not row:
            return False
        eligible = row["is_active"] and (not row["project_id"] or
                    row["project_id"] in visible_project_ids(conn, row))
        # Lease the item without holding a database transaction during SMTP.
        conn.execute("""UPDATE notification SET mail_attempts=mail_attempts+1,
            mail_due=CASE WHEN %s AND mail_attempts < 2 THEN now()+interval '2 minutes' END
            WHERE notification_id=%s""", (eligible, row["notification_id"]))
    if eligible:
        try:
            # Keep file names, meeting titles and project content inside the application.
            send(row["email"], row["title"],
                 row["title"] + ".\n\nĐăng nhập Thanh Âm và mở chuông thông báo để xem chi tiết.")
        except Exception as exc:
            log.warning("Notification delivery failed (%s)", type(exc).__name__)
        else:
            with connection() as conn:
                conn.execute("""UPDATE notification SET mail_due=NULL
                    WHERE notification_id=%s AND created_at=%s""",
                    (row["notification_id"], row["created_at"]))
    return True


def dispatch(stop):
    while not stop.is_set():
        try:
            if deliver_one():
                continue
        except Exception as exc:
            log.warning("Notification queue unavailable (%s)", type(exc).__name__)
        stop.wait(10)
