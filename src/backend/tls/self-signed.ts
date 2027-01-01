import { getErrorMessage } from "../utils/error-message.js";
import { execSync } from "child_process";
import { promises as fs } from "fs";
import path from "path";
import { systemLogger } from "../logging/logger.js";
import { readCertificateInfo } from "./certificate.js";
import { persistSSLEnv } from "./nginx-reload.js";
import { setModeIfSupported } from "../utils/sync-to-disk.js";

const RENEW_WINDOW_MS = 30 * 86_400_000;

export class AutoSSLSetup {
  private static readonly DATA_DIR = process.env.DATA_DIR || "./db/data";
  private static readonly SSL_DIR = path.join(AutoSSLSetup.DATA_DIR, "ssl");
  private static readonly CERT_FILE = path.join(
    AutoSSLSetup.SSL_DIR,
    "termix.crt",
  );
  private static readonly KEY_FILE = path.join(
    AutoSSLSetup.SSL_DIR,
    "termix.key",
  );

  static async initialize(): Promise<void> {
    if (process.env.ENABLE_SSL !== "true") {
      systemLogger.info("SSL not enabled - skipping certificate generation", {
        operation: "ssl_disabled_default",
        enable_ssl: process.env.ENABLE_SSL || "undefined",
        note: "Set ENABLE_SSL=true to enable SSL certificate generation",
      });
      return;
    }

    try {
      // Certificate paths the operator set point at their own certificate,
      // which is never replaced with a self-signed one.
      if (this.hasCustomPaths()) {
        systemLogger.info("Using the SSL certificate from the environment", {
          operation: "ssl_custom_certificate",
          cert_path: process.env.SSL_CERT_PATH,
        });
      } else if (await this.needsSelfSigned()) {
        await this.generateSSLCertificates();
      } else {
        await this.logCertificateInfo();
      }
      this.setupEnvironmentVariables();
    } catch (error) {
      systemLogger.error("Failed to initialize SSL configuration", error, {
        operation: "ssl_auto_init_failed",
      });

      systemLogger.warn("Falling back to HTTP-only mode", {
        operation: "ssl_fallback_http",
      });
    }
  }

  private static hasCustomPaths(): boolean {
    const cert = process.env.SSL_CERT_PATH;
    const key = process.env.SSL_KEY_PATH;
    return (
      !!cert &&
      !!key &&
      (path.resolve(cert) !== path.resolve(this.CERT_FILE) ||
        path.resolve(key) !== path.resolve(this.KEY_FILE))
    );
  }

  /**
   * Only core's own certificate is ever replaced here. One a CA issued keeps
   * being served until it expires, even when nothing renews it.
   */
  private static async needsSelfSigned(): Promise<boolean> {
    let pem: string;
    try {
      await fs.access(this.KEY_FILE);
      pem = await fs.readFile(this.CERT_FILE, "utf8");
    } catch {
      systemLogger.info("SSL certificate not found, will generate one", {
        operation: "ssl_cert_missing",
        cert_path: this.CERT_FILE,
      });
      return true;
    }

    const info = readCertificateInfo(pem);
    if (!info) {
      systemLogger.warn("SSL certificate is unreadable, will generate one", {
        operation: "ssl_cert_invalid",
        cert_path: this.CERT_FILE,
      });
      return true;
    }

    if (
      info.selfSigned &&
      new Date(info.notAfter).getTime() - Date.now() < RENEW_WINDOW_MS
    ) {
      systemLogger.warn(
        "Self-signed SSL certificate is expiring, will regenerate",
        { operation: "ssl_cert_expired", cert_path: this.CERT_FILE },
      );
      return true;
    }

    return false;
  }

  private static async generateSSLCertificates(): Promise<void> {
    try {
      try {
        execSync("openssl version", { stdio: "pipe" });
      } catch {
        throw new Error(
          "OpenSSL is not installed or not available in PATH. Please install OpenSSL to enable SSL certificate generation.",
        );
      }

      await fs.mkdir(this.SSL_DIR, { recursive: true });

      const configFile = path.join(this.SSL_DIR, "openssl.conf");
      const opensslConfig = `
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
req_extensions = v3_req

[dn]
C=US
ST=State
L=City
O=Termix
OU=IT Department
CN=localhost

[v3_req]
basicConstraints = CA:FALSE
keyUsage = nonRepudiation, digitalSignature, keyEncipherment
subjectAltName = @alt_names

[alt_names]
DNS.1 = localhost
DNS.2 = 127.0.0.1
DNS.3 = *.localhost
DNS.4 = termix.local
DNS.5 = *.termix.local
IP.1 = 127.0.0.1
IP.2 = ::1
IP.3 = 0.0.0.0
      `.trim();

      await fs.writeFile(configFile, opensslConfig);

      execSync(`openssl genrsa -out "${this.KEY_FILE}" 2048`, {
        stdio: "pipe",
      });

      execSync(
        `openssl req -new -x509 -key "${this.KEY_FILE}" -out "${this.CERT_FILE}" -days 365 -config "${configFile}" -extensions v3_req`,
        {
          stdio: "pipe",
        },
      );

      setModeIfSupported(this.KEY_FILE, 0o600);
      setModeIfSupported(this.CERT_FILE, 0o644);

      await fs.unlink(configFile);

      systemLogger.success("SSL certificates generated successfully", {
        operation: "ssl_cert_generated",
        cert_path: this.CERT_FILE,
        key_path: this.KEY_FILE,
        valid_days: 365,
      });

      await this.logCertificateInfo();
    } catch (error) {
      throw new Error(
        `SSL certificate generation failed: ${getErrorMessage(error)}`,
        { cause: error },
      );
    }
  }

  private static async logCertificateInfo(): Promise<void> {
    const pem = await fs.readFile(this.CERT_FILE, "utf8").catch(() => "");
    const info = readCertificateInfo(pem);
    if (!info) return;
    systemLogger.info("SSL Certificate Information:", {
      operation: "ssl_cert_info",
      subject: info.subject,
      issuer: info.issuer,
      valid_from: info.notBefore,
      valid_until: info.notAfter,
    });
  }

  /**
   * Values already in the environment win, so custom paths and a real domain
   * survive a restart instead of being reset to the defaults.
   */
  private static setupEnvironmentVariables(): void {
    const { env } = process;
    env.ENABLE_SSL = "true";
    env.SSL_PORT ||= "8443";
    env.SSL_CERT_PATH ||= this.CERT_FILE;
    env.SSL_KEY_PATH ||= this.KEY_FILE;
    env.SSL_DOMAIN ||= "localhost";
    persistSSLEnv(
      env.SSL_PORT,
      env.SSL_CERT_PATH,
      env.SSL_KEY_PATH,
      env.SSL_DOMAIN,
    );
  }
}
