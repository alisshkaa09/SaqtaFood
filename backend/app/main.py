from app.api import market, analysis, day
import logging

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.api.billing import router as billing_router
from app.api.routes import router
from app.api.forecast_tools import router as forecast_tools_router
from app.api.imports import router as imports_router
from app.api.assortment import router as assortment_router
from app.api.auth import router as auth_router
from app.api.admin import router as admin_router
from app.api.applications import router as applications_router
from app.api.trust import router as trust_router
from app.api.places import router as places_router
from app.core.config import get_settings
from app.core.guard import Guard
from app.services import errors

app = FastAPI(title="SaqtaFood API", version="2.0.0", description="SaqtaFood Save marketplace and private SaqtaFood Forecast workflows.")


@app.middleware("http")
async def catch_unexpected_errors(request: Request, call_next):
    # Added before CORS, so the browser can read the answer instead of seeing a network error.
    try:
        return await call_next(request)
    except Exception as exc:
        route = request.scope.get("route")
        # The route template, not the address: an address could hold a number or a token of a person.
        await run_in_threadpool(errors.report_server_error, exc, request.method, getattr(route, "path", "unknown route"))
        return JSONResponse(status_code=500, content={"detail": "На сервере произошла ошибка. Мы записали её. Попробуйте ещё раз через минуту."})


# Inside CORS for the same reason: a refusal must be readable in the browser.
app.add_middleware(Guard)
app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_origins, allow_credentials=False, allow_methods=["GET", "POST", "PUT", "PATCH", "OPTIONS"], allow_headers=["Content-Type", "Authorization", "X-SAQTA-Verification", "Idempotency-Key"])
app.include_router(router)
app.include_router(forecast_tools_router)
app.include_router(imports_router)
app.include_router(assortment_router)
app.include_router(auth_router)
app.include_router(admin_router)
app.include_router(billing_router)
app.include_router(applications_router)
app.include_router(trust_router)
app.include_router(places_router)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    issues = [{"field": ".".join(map(str, error["loc"])), "message": error["msg"]} for error in exc.errors()]
    fields = {error["loc"][-1] for error in exc.errors() if error["loc"]}
    messages = []
    if "customer_phone" in fields:
        messages.append("Укажите телефон Казахстана в формате +7XXXXXXXXXX")
    if "tax_id" in fields:
        messages.append("Проверьте БИН или ИИН: нужно 12 цифр без ошибок")
    if "link" in fields:
        messages.append("Укажите ссылку на сайт, 2ГИС или Instagram")
    if "consent" in fields:
        messages.append("Подтвердите согласие на обработку персональных данных")
    if "pickup_code" in fields:
        messages.append("Укажите шестизначный код получения")
    detail = ". ".join(messages) or "Проверьте введённые данные. Количество должно быть положительным, цены — целыми неотрицательными числами."
    return JSONResponse(status_code=422, content={"detail": detail, "errors": issues})


@app.exception_handler(IntegrityError)
async def integrity_error(request: Request, exc: IntegrityError):
    logging.getLogger("saqta").warning("Database constraint rejected a request")
    return JSONResponse(status_code=409, content={"detail": "Изменение нарушает целостность данных. Обновите страницу и проверьте остаток."})


@app.exception_handler(SQLAlchemyError)
async def database_error(request: Request, exc: SQLAlchemyError):
    logging.getLogger("saqta").error("Database operation failed: %s", type(exc).__name__)
    await run_in_threadpool(errors.record_error, "server", type(exc).__name__, f"{request.method} {getattr(request.scope.get('route'), 'path', 'unknown route')}")
    return JSONResponse(status_code=503, content={"detail": "База данных временно недоступна. Повторите запрос позже."})

app.include_router(market.router)
app.include_router(analysis.router)
app.include_router(day.router)
