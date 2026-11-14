import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { defineConfig, type ServerOptions } from "vite";

export default defineConfig(({ command, mode }) => {
  const server: ServerOptions = {
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8000", ws: true },
    },
  };

  if (command === "serve" && (mode === "lan" || mode === "lan-https")) {
    const host = process.env.SMARTDRIVE_LAN_IP;
    if (!host || !isIPv4(host) || host === "0.0.0.0") {
      throw new Error("Define SMARTDRIVE_LAN_IP com o IPv4 da interface de rede do PC.");
    }

    server.host = host;
    server.port = 5173;
    if (mode === "lan-https") {
      try {
        server.https = {
          cert: readFileSync(new URL("../certs/smartdrive.pem", import.meta.url)),
          key: readFileSync(new URL("../certs/smartdrive-key.pem", import.meta.url)),
        };
      } catch (error) {
        throw new Error("Gera certs/smartdrive.pem e certs/smartdrive-key.pem com mkcert.", { cause: error });
      }
    }
  }

  return { server };
});
