import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const m = vi.hoisted(() => ({
  status: vi.fn(),
  request: vi.fn(),
  tls: vi.fn(),
  upload: vi.fn(),
  load: vi.fn(),
  save: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/api/acme-ssl-api", () => ({
  getCertificateStatus: m.status,
  requestCertificate: m.request,
}));
vi.mock("@/api/tls-api", () => ({
  getTlsStatus: m.tls,
  uploadTlsCertificate: m.upload,
}));
vi.mock("@/api/plugins-api", async (original) => ({
  ...(await original<object>()),
  getPluginAdminSettings: m.load,
  updatePluginAdminSettings: m.save,
}));
vi.mock("sonner", () => ({
  toast: { error: m.error, success: vi.fn(), info: vi.fn() },
}));
const t = (key: string, values?: Record<string, unknown>) =>
  key.replace(/^(features\.acme-ssl|admin)\./, "") +
  (values ? ` ${Object.values(values).join(" ")}` : "");
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t }),
}));

import { Tls } from "@/settings/server/Tls";
import { certState } from "@/settings/server/cert-state";
import { PluginSettingsValidationError } from "@/api/plugins-api";
import type { CertificateStatus } from "@/api/acme-ssl-api";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const certificate = (left: number, life = 90, selfSigned = false) => ({
  subject: "CN=a",
  issuer: "Test CA",
  names: ["termix.example.com"],
  notBefore: at(left - life),
  notAfter: at(left),
  selfSigned,
  fingerprint: "AA",
});
const none: CertificateStatus = {
  tls: { enabled: false, port: 8443, certificate: null, renewal: null },
  running: false,
  autoRenew: false,
  needsNewCheck: false,
  failure: null,
  renewsAt: null,
};
const renewing: CertificateStatus = {
  ...none,
  autoRenew: true,
  renewsAt: at(30),
  tls: { ...none.tls, enabled: true, certificate: certificate(60) },
};

beforeEach(() => {
  m.status.mockReset().mockResolvedValue(none);
  m.request.mockReset().mockResolvedValue(null);
  m.tls.mockReset().mockResolvedValue(none.tls);
  m.upload.mockReset().mockResolvedValue(none.tls);
  m.load.mockReset().mockResolvedValue({});
  m.save.mockReset().mockResolvedValue({});
  m.error.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const type = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });

describe("certState", () => {
  const state = (left: number, life?: number) =>
    certState({ ...none.tls, certificate: certificate(left, life) });
  it("says when a certificate is close to its end for its length", () => {
    expect(certState(null)).toBe("none");
    expect(state(40)).toBe("valid");
    expect(state(20)).toBe("expiring");
    expect(state(4, 6)).toBe("valid");
    expect(state(1, 6)).toBe("expiring");
    expect(state(-1)).toBe("expired");
  });
  it("lets one that renews by itself get closer", () => {
    const state = (left: number, life?: number) =>
      certState({ ...none.tls, certificate: certificate(left, life) }, true);
    expect(state(20)).toBe("valid");
    expect(state(6)).toBe("expiring");
    expect(state(1.5, 6)).toBe("valid");
    expect(state(0.5, 6)).toBe("expiring");
  });
});

describe("getting a certificate", () => {
  it("needs only a domain", async () => {
    render(<Tls />);
    await screen.findByLabelText("domain");
    expect(button("get").disabled).toBe(true);
    expect(screen.getByText("port 8443")).toBeTruthy();
    expect(screen.getByText("checkHint.http")).toBeTruthy();

    await type("domain", " termix.example.com ");
    fireEvent.click(button("get"));
    await waitFor(() => expect(m.request).toHaveBeenCalled());
    expect(m.save).toHaveBeenCalledWith("acme-ssl", {
      domain: "termix.example.com",
      email: "",
      challengeType: "http-01",
      provider: "letsencrypt",
      directoryUrl: "",
      autoRenew: true,
    });
  });

  it("asks for a Cloudflare token, and keeps a saved one", async () => {
    m.load.mockResolvedValue({
      domain: "termix.example.com",
      challengeType: "dns-cloudflare",
    });
    render(<Tls />);
    await screen.findByLabelText("token");
    expect(button("get").disabled).toBe(true);
    await type("token", "secret");
    fireEvent.click(button("get"));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(
        "acme-ssl",
        expect.objectContaining({ cloudflareToken: "secret" }),
      ),
    );
    await waitFor(() => expect(button("get").disabled).toBe(false));
    fireEvent.click(button("get"));
    await waitFor(() => expect(m.save).toHaveBeenCalledTimes(2));
    expect(m.save.mock.calls[1][1]).not.toHaveProperty("cloudflareToken");
  });

  it("shows a refused field and starts nothing", async () => {
    m.save.mockRejectedValue(
      new PluginSettingsValidationError({ domain: "x" }),
    );
    render(<Tls />);
    await type("domain", "10.0.0.1");
    fireEvent.click(button("get"));
    expect(await screen.findByText("invalid.privateAddress")).toBeTruthy();
    expect(m.request).not.toHaveBeenCalled();
    await type("domain", "a b.com");
    fireEvent.click(button("get"));
    expect(await screen.findByText("invalid.domain")).toBeTruthy();
  });

  it("takes an IP address, proven on port 80", async () => {
    m.load.mockResolvedValue({
      domain: "termix.example.com",
      challengeType: "dns-cloudflare",
    });
    render(<Tls />);
    await screen.findByLabelText("token");
    for (const address of ["8.8.8.8", "2a00:1450::1", "[2a00:1450::1]:8443"]) {
      await type("domain", address);
      expect(screen.queryByLabelText("token"), address).toBeNull();
      expect(screen.getByText("checkHint.address")).toBeTruthy();
    }
    fireEvent.click(button("get"));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(
        "acme-ssl",
        expect.objectContaining({ challengeType: "http-01" }),
      ),
    );
    await type("domain", "a1:b.example.com");
    expect(screen.getByLabelText("token")).toBeTruthy();
  });

  it("says when it has to wait", async () => {
    m.request.mockResolvedValue({ code: "tooSoon", retryAt: at(1) });
    render(<Tls />);
    await type("domain", "termix.example.com");
    fireEvent.click(button("get"));
    expect(
      await screen.findByText("failure.tooSoon termix.example.com"),
    ).toBeTruthy();
    expect(screen.getByText(/^retry /)).toBeTruthy();
  });

  it("says when the request could not start", async () => {
    m.request.mockRejectedValue(new Error("500"));
    render(<Tls />);
    await type("domain", "termix.example.com");
    fireEvent.click(button("get"));
    await waitFor(() => expect(m.error).toHaveBeenCalledWith("startFailed"));
  });

  it("follows a running request to its end", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.status.mockResolvedValueOnce({ ...renewing, running: true });
    m.status.mockResolvedValue(renewing);
    render(<Tls />);
    expect(
      (
        await screen.findByRole<HTMLButtonElement>("button", {
          name: "getting",
        })
      ).disabled,
    ).toBe(true);
    await vi.advanceTimersByTimeAsync(2100);
    expect(await screen.findByRole("button", { name: "get" })).toBeTruthy();
    const calls = m.status.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(m.status).toHaveBeenCalledTimes(calls);
  });
});

describe("a certificate that renews", () => {
  it("shows when, and can be turned off", async () => {
    m.status.mockResolvedValue(renewing);
    render(<Tls />);
    expect(await screen.findByText(/^renews /)).toBeTruthy();
    expect(screen.queryByText(/^sslNotRenewed/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "turnOff" }));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith("acme-ssl", { autoRenew: false }),
    );
  });

  it("that is due says so", async () => {
    m.status.mockResolvedValue({ ...renewing, renewsAt: at(-0.01) });
    render(<Tls />);
    expect(await screen.findByText("renewsNow")).toBeTruthy();
  });

  it("shows why it failed, in plain words and theirs", async () => {
    m.load.mockResolvedValue({ domain: "termix.example.com" });
    m.status.mockResolvedValue({
      ...renewing,
      renewsAt: at(-1),
      failure: { code: "unreachable", detail: "Timeout", retryAt: null },
    });
    render(<Tls />);
    expect(
      await screen.findByText("failure.unreachable termix.example.com"),
    ).toBeTruthy();
    expect(screen.getByText("Timeout")).toBeTruthy();
    expect(screen.queryByText(/^renews/)).toBeNull();
  });

  it("asks for another way when it used the DNS plugin", async () => {
    m.load.mockResolvedValue({
      domain: "termix.example.com",
      challengeType: "dns-plugin",
    });
    m.status.mockResolvedValue({
      ...renewing,
      needsNewCheck: true,
      failure: { code: "dnsPlugin", detail: null, retryAt: null },
    });
    render(<Tls />);
    expect(await screen.findAllByText(/^failure.dnsPlugin/)).toHaveLength(1);
    expect(screen.queryByText(/^renews /)).toBeNull();
    expect(button("get").disabled).toBe(true);
  });
});

describe("uploading", () => {
  const uploaded = {
    ...none,
    tls: { ...none.tls, enabled: true, certificate: certificate(60) },
  };

  it("opens for an uploaded certificate and says nothing renews it", async () => {
    m.status.mockResolvedValue(uploaded);
    render(<Tls />);
    expect(await screen.findByText(/^sslNotRenewed/)).toBeTruthy();
    expect(await screen.findByLabelText("sslManualCert")).toBeTruthy();
    expect(screen.queryByText(/uploadStops/)).toBeNull();
  });

  it("warns that it stops automatic renewal", async () => {
    m.status.mockResolvedValue(renewing);
    render(<Tls />);
    fireEvent.click(await screen.findByText("upload"));
    expect(screen.getByText(/uploadStops/)).toBeTruthy();
    fireEvent.click(button("sslManualUpload"));
    expect(m.error).toHaveBeenCalledWith("sslManualRequiresFields");

    await type("sslManualCert", "CERT");
    await type("sslManualKey", "KEY");
    fireEvent.click(button("sslManualUpload"));
    await waitFor(() =>
      expect(m.upload).toHaveBeenCalledWith({
        certificate: "CERT",
        privateKey: "KEY",
      }),
    );
  });

  it("still works when automatic certificates did not start", async () => {
    m.status.mockRejectedValue(new Error("404"));
    m.tls.mockResolvedValue(uploaded.tls);
    m.upload.mockRejectedValue({
      response: { data: { error: "Key does not match" } },
    });
    render(<Tls />);
    expect(await screen.findByText(/^sslNames/)).toBeTruthy();
    expect(screen.queryByText("autoRenew")).toBeNull();
    await type("sslManualCert", "CERT");
    await type("sslManualKey", "KEY");
    fireEvent.click(button("sslManualUpload"));
    await waitFor(() =>
      expect(m.error).toHaveBeenCalledWith("Key does not match"),
    );
  });
});
