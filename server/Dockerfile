# Use Debian-based Node image as the base
FROM node:20-bookworm-slim

# Install compilation dependencies: g++ (C++), python3 (Python), and default-jdk (Java)
RUN apt-get update && apt-get install -y \
    g++ \
    python3 \
    default-jdk \
    && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Copy package files and install dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy the rest of the backend code
COPY . .
RUN chmod +x sandbox/run-limited.sh

# Run as a dedicated, unprivileged user. Previously this container ran
# everything — the Express server AND every submitted code execution — as
# root (the image's default), so any code-execution compromise had root
# in the container from the start, with read/write access to this whole
# app directory and full env var visibility. `node` already provides an
# unprivileged `node` user in this base image.
RUN chown -R node:node /app
USER node

# Set environment variables
ENV PORT=5001
ENV NODE_ENV=production

# Expose the API port
EXPOSE 5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 5001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Start the server
CMD ["node", "index.js"]
