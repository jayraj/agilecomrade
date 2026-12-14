"""Transactional email delivery through Brevo (OTP codes, password resets).

The backend owns every send. Supabase Auth keeps passwords/sessions; Brevo only
delivers the app-generated one-time codes. The API key stays server-side and is
never exposed to the browser (the frontend has no VITE_* email variables).
"""

import html
import logging

import requests

from config import settings

logger = logging.getLogger(__name__)

BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email"
_TIMEOUT = 15

_SUBJECTS = {
    "login": "Your Agile Comrade login code",
    "register": "Verify your email for Agile Comrade",
    "reset": "Your Agile Comrade password reset code",
}

_INTROS = {
    "login": "Use this code to finish logging in.",
    "register": "Use this code to verify your email and finish creating your account.",
    "reset": "Use this code to reset your Agile Comrade password.",
}


class EmailNotConfigured(RuntimeError):
    """Raised when Brevo credentials are missing and dry-run is off."""


class EmailSendError(RuntimeError):
    """Raised when Brevo rejects a send request."""


def _sender() -> dict:
    return {
        "email": (settings.brevo_sender_email or "").strip(),
        "name": (settings.brevo_sender_name or "Agile Comrade").strip(),
    }


def send_email(to: str, subject: str, html_content: str, text_content: str = "") -> None:
    """Send one transactional email through Brevo.

    Raises EmailNotConfigured when no API key/sender is set (unless
    EMAIL_DRY_RUN is on, in which case the send is skipped and logged).
    """
    recipient = (to or "").strip().lower()
    if not recipient:
        raise EmailSendError("Missing recipient address")

    if settings.email_dry_run:
        logger.warning(
            "EMAIL_DRY_RUN: skipped send to %s (subject=%s)\n%s",
            recipient,
            subject,
            text_content or html_content,
        )
        return
    if not (settings.brevo_api_key or "").strip():
        raise EmailNotConfigured("BREVO_API_KEY is not configured")
    if not (settings.brevo_sender_email or "").strip():
        raise EmailNotConfigured("BREVO_SENDER_EMAIL is not configured")

    payload = {
        "sender": _sender(),
        "to": [{"email": recipient}],
        "subject": subject,
        "htmlContent": html_content,
        "textContent": text_content or "",
        "tracking": {"opens": False, "clicks": False},
    }
    try:
        response = requests.post(
            BREVO_ENDPOINT,
            json=payload,
            headers={
                "api-key": settings.brevo_api_key.strip(),
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            timeout=_TIMEOUT,
        )
    except requests.RequestException as e:
        raise EmailSendError(f"Brevo request failed: {e}") from e

    if response.status_code >= 400:
        # Log the status only; the response body can echo the recipient.
        logger.error("Brevo send failed: HTTP %s", response.status_code)
        raise EmailSendError(f"Brevo rejected the request (HTTP {response.status_code})")


def send_otp_email(to: str, code: str, purpose: str, ttl_minutes: int = 10) -> None:
    """Send a one-time code email branded for the given auth purpose."""
    purpose = purpose if purpose in _SUBJECTS else "login"
    safe_code = html.escape(str(code))
    expires = f"{max(1, int(ttl_minutes))} minutes"

    text_content = (
        f"Agile Comrade\n\n"
        f"{_INTROS[purpose]}\n\n"
        f"Your one-time code: {code}\n\n"
        f"This code expires in {expires}. If you didn't request it, you can ignore this email.\n"
    )
    html_content = f"""<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#1e293b;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;padding:28px;">
      <p style="margin:0 0 4px;font-size:12px;letter-spacing:0.14em;text-transform:uppercase;color:#64748b;">Agile Comrade</p>
      <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;">{html.escape(_SUBJECTS[purpose])}</h1>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#475569;">{html.escape(_INTROS[purpose])}</p>
      <div style="margin:0 0 16px;padding:16px;text-align:center;background:#f1f5f9;border-radius:10px;">
        <span style="font-family:'JetBrains Mono',monospace;font-size:30px;letter-spacing:8px;font-weight:700;color:#1d4ed8;">{safe_code}</span>
      </div>
      <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#475569;">This code expires in <strong>{expires}</strong>.</p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">If you didn't request this code, you can safely ignore this email.</p>
    </div>
  </body>
</html>"""
    send_email(to, _SUBJECTS[purpose], html_content, text_content)
