# Build from the repo root: docker build -f reconciler/Dockerfile .
FROM rust:1-slim-bookworm AS build
WORKDIR /app
COPY reconciler/Cargo.toml reconciler/Cargo.lock ./
# Compile dependencies in their own layer so source edits rebuild quickly.
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release --locked && rm -rf src
COPY reconciler/src ./src
RUN touch src/main.rs && cargo build --release --locked

# TLS roots are compiled in (webpki-roots), so no CA package is needed.
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /app/target/release/velo-reconciler /velo-reconciler
ENTRYPOINT ["/velo-reconciler"]
