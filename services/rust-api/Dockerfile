FROM rust:latest AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock* ./
COPY crates ./crates
COPY services/rust-api ./services/rust-api
RUN cargo build --release -p math-engine-api
FROM debian:stable-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/math-engine-api /usr/local/bin/math-engine-api
EXPOSE 8081
ENV MATH_ENGINE_LISTEN_ADDR=0.0.0.0:8081
HEALTHCHECK --interval=10s --timeout=3s CMD curl -fsS http://localhost:8081/ready || exit 1
CMD ["math-engine-api"]
