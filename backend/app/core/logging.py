import logging
import re
import sys
from app.core.middleware import request_id_ctx_var

SENSITIVE_PATTERNS = [
    (re.compile(r'("password"\s*:\s*")[^"]+(")', re.IGNORECASE), r'\1[REDACTED_PASSWORD]\2'),
    (re.compile(r'("token"\s*:\s*")[^"]+(")', re.IGNORECASE), r'\1[REDACTED_TOKEN]\2'),
    (re.compile(r'(Bearer\s+)[A-Za-z0-9\-\._~\+\/]+=*', re.IGNORECASE), r'\1[REDACTED_TOKEN]'),
    (re.compile(r'("account_number"\s*:\s*")[^"]+(")', re.IGNORECASE), r'\1[REDACTED_ACCOUNT]\2'),
    (re.compile(r'("ssn"\s*:\s*")[^"]+(")', re.IGNORECASE), r'\1[REDACTED_SSN]\2'),
    (re.compile(r'("dob"\s*:\s*")[^"]+(")', re.IGNORECASE), r'\1[REDACTED_DOB]\2'),
    (re.compile(r'("otp"\s*:\s*")[^"]+(")', re.IGNORECASE), r'\1[REDACTED_OTP]\2'),
    (re.compile(r'(OTP:\s*)\d{6}', re.IGNORECASE), r'\1[REDACTED_OTP]'),
]


class PHIRedactingFilter(logging.Filter):
    """Log filter that ensures request_id is present and redacts credentials/PHI."""

    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "request_id"):
            try:
                record.request_id = request_id_ctx_var.get()
            except Exception:
                record.request_id = "system"

        if isinstance(record.msg, str):
            for pattern, replacement in SENSITIVE_PATTERNS:
                record.msg = pattern.sub(replacement, record.msg)
        if record.args:
            args_list = list(record.args) if isinstance(record.args, tuple) else record.args
            if isinstance(args_list, list):
                for i, arg in enumerate(args_list):
                    if isinstance(arg, str):
                        for pattern, replacement in SENSITIVE_PATTERNS:
                            arg = pattern.sub(replacement, arg)
                        args_list[i] = arg
                record.args = tuple(args_list) if isinstance(record.args, tuple) else args_list
        return True


def setup_logging(debug: bool = False) -> None:
    log_level = logging.DEBUG if debug else logging.INFO
    formatter = logging.Formatter(
        fmt="%(asctime)s [%(levelname)s] [%(name)s] [req_id=%(request_id)s]: %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%SZ",
    )

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(formatter)
    handler.addFilter(PHIRedactingFilter())

    root_logger = logging.getLogger()
    root_logger.setLevel(log_level)
    root_logger.handlers = [handler]

    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)
