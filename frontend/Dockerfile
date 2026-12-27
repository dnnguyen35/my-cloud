# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /app/frontend
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM nginx:stable-alpine
ENV PORT=8080 BACKEND_URL=http://backend:3000
COPY --from=build /app/frontend/dist /srv/cloud
COPY <<'NGINX' /etc/nginx/cloud.conf.template
worker_processes auto;
pid /tmp/nginx.pid;
error_log /dev/stderr crit;
events {}
http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    access_log off;
    server_tokens off;
    client_body_temp_path /tmp/client;
    proxy_temp_path /tmp/proxy;
    fastcgi_temp_path /tmp/fastcgi;
    uwsgi_temp_path /tmp/uwsgi;
    scgi_temp_path /tmp/scgi;

    server {
        listen ${PORT};
        root /srv/cloud;
        add_header Referrer-Policy no-referrer always;
        add_header X-Content-Type-Options nosniff always;
        add_header Content-Security-Policy "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; frame-src https://drive.google.com; connect-src 'self' https://www.googleapis.com https://*.googleusercontent.com; img-src 'self' data: blob:" always;

        # Resolve on request so the UI can still load during an API outage.
        resolver ${DNS_RESOLVER} valid=15s ipv6=off;
        resolver_timeout 5s;
        location ~ ^/(api(/|$)|healthz$|readyz$) {
            set $backend "${BACKEND_URL}";
            proxy_pass $backend;
            proxy_ssl_server_name on;
            proxy_ssl_verify on;
            proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
            proxy_ssl_verify_depth 4;
            proxy_set_header X-Forwarded-For $remote_addr;
            proxy_connect_timeout 5s;
            proxy_read_timeout 95s;
            proxy_next_upstream off;
            proxy_redirect off;
        }
        location = / { try_files /index.html =404; }
        location ~ "^/s/[A-Za-z0-9_-]{22}$" { try_files /index.html =404; }
        location /assets/ { expires 1y; }
        location /brand/ { expires 1h; }
        location / { return 404; }
    }
}
NGINX
USER nginx
EXPOSE 8080
CMD ["sh", "-ec", "export DNS_RESOLVER=${DNS_RESOLVER:-$(awk '/^nameserver / {print $2; exit}' /etc/resolv.conf)}; envsubst '$PORT $BACKEND_URL $DNS_RESOLVER' < /etc/nginx/cloud.conf.template > /tmp/cloud.conf; exec nginx -c /tmp/cloud.conf -g 'daemon off;'"]
