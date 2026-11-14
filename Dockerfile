FROM golang:1.25-alpine AS builder

WORKDIR /app

ENV GOPROXY=https://goproxy.cn,direct

COPY go.mod go.sum ./
RUN go mod download

COPY . .

RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o ./homelab-reader main.go

FROM alpine:3.24

ARG UID=1000
ARG GID=1000

RUN apk add --no-cache ca-certificates tzdata && \
    addgroup -g $GID -S appgroup && \
    adduser -u $UID -S appuser -G appgroup

WORKDIR /app

COPY --from=builder /app/homelab-reader .

RUN mkdir -p /app/data && chown -R appuser:appgroup /app
RUN mkdir -p /app/books && chown -R appuser:appgroup /app

USER appuser

EXPOSE 8087

ENTRYPOINT ["./homelab-reader"]