FROM python:3.12-slim
WORKDIR /app
COPY backend/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt \
    && useradd --create-home --uid 10001 rootbox
COPY backend /app/backend
USER rootbox
EXPOSE 8000
CMD ["uvicorn", "backend.app:app_from_env", "--factory", "--host", "0.0.0.0", "--port", "8000"]
