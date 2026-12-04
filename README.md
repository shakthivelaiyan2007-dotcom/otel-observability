# Full-Stack API Observability (FOSS CIT End Project)

Node.js REST API instrumented with OpenTelemetry. Telemetry flows through the OpenTelemetry Collector to
**Tempo** (traces), **Prometheus** (metrics) and **Loki** (logs), explored in **Grafana**.

## Architecture
```
Node.js shop-api --OTLP/HTTP--> OTel Collector --+--> Tempo       (traces)
 (traces, metrics, logs)         :4318            +--> Prometheus  (metrics, scraped from :8889)
                                                  +--> Loki        (logs, OTLP)
                                                         |
                                                     Grafana :3000 (dashboard + Explore)
```

## Endpoints
| Endpoint | Purpose |
|---|---|
| GET /products | Fast endpoint |
| POST /checkout | Normal order (~300 ms) |
| POST /buy-now | **Deliberately slow** "Buy Now" (~3 s); `charge-payment` span is the bottleneck |
| GET /error | Returns HTTP 500 |

Spans: `validate-cart`, `check-inventory`, `charge-payment`, `save-order`.
Attributes: `app.user.id`, `order.id`, `order.type`, `payment.provider`, `payment.latency_ms`, `db.system`.
Metrics: `http_request_duration_seconds`, `checkout_step_duration_seconds`, `orders_created_total`.
Logs carry `trace_id` and `span_id`.

## Prerequisites
Node.js 18+, npm, Docker + Docker Compose.

## Run
```bash
# 1. Start the observability stack
docker compose up -d

# 2. Start the API
cd app
npm install
npm start

# 3. In another terminal, generate traffic
node load-test.js
```
Open Grafana: http://localhost:3000 (no login) -> Dashboards -> **Shop API Observability**.

## Find the cause of the 3-second delay
1. Dashboard: p95 latency for `/buy-now` jumps to ~3 s.
2. "p95 duration by checkout step": `charge-payment` is ~2.5 s, other steps are small.
3. "Slow traces" table: click a Trace ID -> waterfall shows `charge-payment` taking most of the time.
4. In the trace, click "Logs for this span" -> log line "Payment gateway responding slowly".

## Stop
```bash
docker compose down
```

## Demo
- Recorded demo: <https://drive.google.com/file/d/1UJy15zZmvrwtd7lI61Tki_t0y9rCvERD/view?usp=drivesdk>
- GitHub repo: <https://github.com/shakthivelaiyan2007-dotcom/otel-observability>
