from email.message import EmailMessage
from http.client import HTTPException as HTTPTransportError
import json
import smtplib
import ssl
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from legacyledger import config


def _valid_webhook() -> bool:
    try:
        parsed = urlsplit(config.ALERT_WEBHOOK_URL)
        return parsed.scheme in {"http", "https"} and bool(parsed.hostname)
    except ValueError:
        return False


IN_APP_DELIVERY_DETAIL = "Shown in owner portal banner and Asset Release screen"


def alert_transport_status() -> dict:
    return {
        "smtp_configured": bool(config.ALERT_SMTP_HOST),
        "webhook_configured": _valid_webhook(),
    }


def dispatch_safety_alerts(
    *, owner_name: str, contact_email: str | None, contact_phone: str | None,
    request_id: int | None, claimant_name: str | None, veto_deadline_at, is_test: bool = False,
) -> list[dict]:
    url = f"{config.APP_PUBLIC_URL}/owner/alerts"
    deadline = veto_deadline_at.isoformat() if veto_deadline_at else None
    in_app = "Test alert shown here" if is_test else IN_APP_DELIVERY_DETAIL

    if not config.ALERT_SMTP_HOST:
        email = ("SIMULATED_LOGGED", "Simulated (SMTP not configured)")
    elif not contact_email:
        email = ("SIMULATED_LOGGED", "Simulated (no alert email saved)")
    else:
        try:
            message = EmailMessage()
            message["From"] = config.ALERT_SMTP_FROM
            message["To"] = contact_email
            message["Subject"] = "Test safety alert" if is_test else f"Asset release request #{request_id}"
            body = "This is a test of your asset vault safety alerts."
            if not is_test:
                body = (
                    f"{claimant_name} requested asset release for your vault. "
                    f"Review the request before the veto deadline ({deadline})."
                )
            message.set_content(f"Hello {owner_name},\n\n{body}\n\n{url}")
            with smtplib.SMTP(config.ALERT_SMTP_HOST, config.ALERT_SMTP_PORT, timeout=config.ALERT_TIMEOUT_SECONDS) as smtp:
                if config.ALERT_SMTP_USE_TLS:
                    smtp.starttls(context=ssl.create_default_context())
                if config.ALERT_SMTP_USER and config.ALERT_SMTP_PASSWORD:
                    smtp.login(config.ALERT_SMTP_USER, config.ALERT_SMTP_PASSWORD)
                smtp.send_message(message)
            email = ("DELIVERED", f"Sent via SMTP to {contact_email}")
        except (OSError, ValueError) as exc:
            email = ("FAILED", f"SMTP delivery failed ({type(exc).__name__})")

    if not config.ALERT_WEBHOOK_URL:
        webhook = ("SIMULATED_LOGGED", "Simulated (webhook not configured)")
    elif not _valid_webhook():
        webhook = ("FAILED", "Webhook requires a valid HTTP or HTTPS URL")
    else:
        payload = {
            "event": "safety_alert_test" if is_test else "asset_release_safety_alert",
            "is_test": is_test, "request_id": request_id, "owner_name": owner_name,
            "contact_phone": contact_phone, "claimant_name": claimant_name,
            "veto_deadline_at": deadline, "veto_url": url,
        }
        try:
            request = Request(
                config.ALERT_WEBHOOK_URL, data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"}, method="POST",
            )
            with urlopen(request, timeout=config.ALERT_TIMEOUT_SECONDS) as response:
                status = response.status
            webhook = ("DELIVERED", f"Webhook accepted alert (HTTP {status})") if 200 <= status < 300 else (
                "FAILED", f"Webhook returned HTTP {status}",
            )
        except HTTPError as exc:
            webhook = ("FAILED", f"Webhook returned HTTP {exc.code}")
        except (OSError, ValueError, HTTPTransportError) as exc:
            webhook = ("FAILED", f"Webhook delivery failed ({type(exc).__name__})")

    return [
        {"channel": channel, "status": status, "delivery_detail": detail}
        for channel, (status, detail) in (
            ("IN_APP", ("DELIVERED", in_app)), ("EMAIL", email), ("WHATSAPP", webhook),
        )
    ]
