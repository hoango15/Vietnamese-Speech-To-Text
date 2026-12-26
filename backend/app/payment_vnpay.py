
import hashlib
import hmac
from datetime import datetime, timedelta
from urllib.parse import urlencode, quote_plus
from datetime import timezone

import httpx


VN_TZ = timezone(timedelta(hours=7))

QUERY_REQUEST = (
    "RequestId", "Version", "Command", "TmnCode", "TxnRef", "TransactionDate",
    "CreateDate", "IpAddr", "OrderInfo",
)
REFUND_REQUEST = (
    "RequestId", "Version", "Command", "TmnCode", "TransactionType", "TxnRef", "Amount",
    "TransactionNo", "TransactionDate", "CreateBy", "CreateDate", "IpAddr", "OrderInfo",
)
TRANSACTION_RESPONSE = (
    "ResponseId", "Command", "ResponseCode", "Message", "TmnCode", "TxnRef", "Amount",
    "BankCode", "PayDate", "TransactionNo", "TransactionType", "TransactionStatus", "OrderInfo",
)


class VNPayEvidenceError(RuntimeError):
    pass


class VNPay:
    def __init__(
        self,
        tmn_code: str,
        hash_secret: str,
        vnp_url: str,
        return_url: str,
        ipn_url: str = "",
    ):
        self.tmn_code = tmn_code
        self.hash_secret = hash_secret
        self.vnp_url = vnp_url
        self.return_url = return_url
        self.ipn_url = ipn_url

    def _hmac_sha512(self, data: str) -> str:
        return hmac.new(
            self.hash_secret.encode("utf-8"),
            data.encode("utf-8"),
            hashlib.sha512,
        ).hexdigest()

    def merchant_transaction(self, endpoint, command, params):
        request_fields = REFUND_REQUEST if command == "refund" else QUERY_REQUEST
        response_fields = TRANSACTION_RESPONSE
        if command == "querydr":
            response_fields += ("PromotionCode", "PromotionAmount")
        request = {
            **params, "vnp_Version": "2.1.0", "vnp_Command": command, "vnp_TmnCode": self.tmn_code,
            "vnp_CreateDate": datetime.now(VN_TZ).strftime("%Y%m%d%H%M%S"),
        }
        request["vnp_SecureHash"] = self._hmac_sha512("|".join(request["vnp_" + field] for field in request_fields))
        try:
            with httpx.Client(timeout=8, follow_redirects=False, trust_env=False) as client:
                response = client.post(endpoint, json=request)
                response.raise_for_status()
                data = response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise VNPayEvidenceError("VNPAY merchant response unavailable") from error
        if not isinstance(data, dict):
            raise VNPayEvidenceError("Invalid VNPAY response")
        result = {}
        for field in response_fields:
            key = "vnp_" + field
            value = data.get(key)
            if value is not None and (type(value) not in (str, int) or "|" in str(value)):
                raise VNPayEvidenceError("Invalid signed VNPAY field")
            result[key] = "" if value is None else str(value)
        digest = data.get("vnp_SecureHash")
        if not isinstance(digest, str) or not digest.isascii() or not hmac.compare_digest(
                self._hmac_sha512("|".join(result.values())), digest.lower()):
            raise VNPayEvidenceError("Invalid VNPAY transaction signature")
        return result

    @staticmethod
    def _encode_params(params: dict) -> str:
        """Sắp xếp và URL-encode tương tự Java TreeMap + URLEncoder."""
        sorted_params = sorted(params.items())

        return urlencode(
            sorted_params,
            quote_via=quote_plus,
            safe="",
            encoding="utf-8",
            errors="strict",
        )

    def create_payment_url(self, payment_data: dict) -> str:
        amount = int(payment_data["amount"])

        if amount <= 0:
            raise ValueError("Amount must be greater than zero")

        now = datetime.now(VN_TZ)

        params = {
            "vnp_Version": "2.1.0",
            "vnp_Command": "pay",
            "vnp_TmnCode": self.tmn_code,
            "vnp_Amount": str(amount * 100),
            "vnp_CurrCode": "VND",
            "vnp_TxnRef": str(payment_data["txn_ref"]),
            "vnp_OrderInfo": str(payment_data["order_info"]),
            "vnp_OrderType": "other",
            "vnp_Locale": "vn",
            "vnp_ReturnUrl": self.return_url,
            "vnp_IpAddr": str(payment_data["ip_addr"]),
            "vnp_CreateDate": now.strftime("%Y%m%d%H%M%S"),
            "vnp_ExpireDate": (
                now + timedelta(minutes=15)
            ).strftime("%Y%m%d%H%M%S"),
        }

        bank_code = payment_data.get("bank_code")
        if bank_code:
            params["vnp_BankCode"] = str(bank_code)

        # Chữ ký được tạo từ các tham số đã sắp xếp.
        hash_data = self._encode_params(params)
        secure_hash = self._hmac_sha512(hash_data)

        query_string = self._encode_params(params)

        return (
            f"{self.vnp_url}?{query_string}"
            f"&vnp_SecureHash={secure_hash}"
        )

    def verify_ipn(self, params: dict) -> bool:
        """Xác thực chữ ký callback/IPN từ VNPay."""

        received_hash = str(params.get("vnp_SecureHash", ""))

        if not received_hash or not received_hash.isascii():
            return False

        # Không đưa hai trường chữ ký vào chuỗi hash.
        signing_params = {
            key: str(value)
            for key, value in params.items()
            if key not in ("vnp_SecureHash", "vnp_SecureHashType")
            and value is not None
        }

        hash_data = self._encode_params(signing_params)
        calculated_hash = self._hmac_sha512(hash_data)

        return hmac.compare_digest(
            calculated_hash.lower(),
            received_hash.lower(),
        )
