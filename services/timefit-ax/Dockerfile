FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-osd tesseract-ocr-data-eng tesseract-ocr-data-kor \
    && npm ci --omit=dev --no-audit --no-fund
COPY server.mjs receipt-envelope.mjs receipt-images.mjs receipt-llm.mjs receipt-schema.json sqlite-idempotency.mjs ./
RUN install -d -m 0700 -o node -g node /var/lib/timefit-ax-receipt
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
