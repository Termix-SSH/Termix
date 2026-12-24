//! NTLM and Negotiate tokens for the login of an RD Gateway. JS owns the HTTP
//! side and passes the raw tokens in and out.

use ironrdp::connector::sspi::generator::GeneratorState;
use ironrdp::connector::sspi::ntlm::NtlmConfig;
use ironrdp::connector::sspi::{
    self, AuthIdentity, AuthIdentityBuffers, BufferType, ClientRequestFlags, CredentialUse, Credentials,
    CredentialsBuffers, DataRepresentation, KerberosConfig, Negotiate, NegotiateConfig, Ntlm, SecurityBuffer,
    SecurityStatus, Sspi, SspiImpl, Username,
};
use js_sys::Function;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

use crate::rdp::network_request;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    username: String,
    #[serde(default)]
    domain: String,
    password: String,
    /// "HTTP/gateway.example.com"
    target: String,
    #[serde(default)]
    client_name: String,
    /// Kerberos is only tried when a KDC is set.
    #[serde(default)]
    kdc_url: String,
    /// The tls-server-end-point binding of the TLS connection.
    #[serde(default)]
    channel_binding: Vec<u8>,
}

enum Backend {
    Ntlm(Ntlm, Option<AuthIdentityBuffers>),
    Negotiate(Box<Negotiate>, Option<CredentialsBuffers>),
}

#[wasm_bindgen]
pub struct GatewayAuth {
    backend: Backend,
    target: String,
    channel_binding: Option<Vec<u8>>,
    network: Option<Function>,
    complete: bool,
}

#[wasm_bindgen]
impl GatewayAuth {
    #[wasm_bindgen(constructor)]
    pub fn new(config: &str, negotiate: bool, network: Option<Function>) -> Result<GatewayAuth, JsValue> {
        Self::create(config, negotiate, network).map_err(|e| JsValue::from_str(&e))
    }

    /// Takes the gateway's token, empty on the first call, and returns ours.
    pub fn step(&mut self, input: &[u8]) -> Result<Vec<u8>, JsValue> {
        self.initialize(input).map_err(|e| JsValue::from_str(&e))
    }

    #[wasm_bindgen(getter)]
    pub fn complete(&self) -> bool {
        self.complete
    }
}

impl GatewayAuth {
    fn create(config: &str, negotiate: bool, network: Option<Function>) -> Result<Self, String> {
        let config: Config = serde_json::from_str(config).map_err(|e| e.to_string())?;
        let identity = AuthIdentity {
            username: username(&config.username, &config.domain)?,
            password: config.password.into(),
        };
        let backend = if negotiate {
            let (protocol_config, packages): (Box<dyn sspi::negotiate::ProtocolConfig>, &str) =
                if config.kdc_url.is_empty() {
                    (Box::new(NtlmConfig::new(config.client_name.clone())), "ntlm")
                } else {
                    (
                        Box::new(KerberosConfig::new(&config.kdc_url, config.client_name.clone())),
                        "kerberos,ntlm",
                    )
                };
            let mut negotiate = Negotiate::new_client(NegotiateConfig {
                protocol_config,
                package_list: Some(packages.to_owned()),
                client_computer_name: config.client_name,
            })
            .map_err(|e| e.to_string())?;
            let credentials = Credentials::AuthIdentity(identity);
            let handle = negotiate
                .acquire_credentials_handle()
                .with_credential_use(CredentialUse::Outbound)
                .with_auth_data(&credentials)
                .execute(&mut negotiate)
                .map_err(|e| e.to_string())?
                .credentials_handle;
            Backend::Negotiate(Box::new(negotiate), handle)
        } else {
            let mut ntlm = Ntlm::with_config(NtlmConfig::new(config.client_name));
            let handle = ntlm
                .acquire_credentials_handle()
                .with_credential_use(CredentialUse::Outbound)
                .with_auth_data(&identity)
                .execute(&mut ntlm)
                .map_err(|e| e.to_string())?
                .credentials_handle;
            Backend::Ntlm(ntlm, handle)
        };
        Ok(Self {
            backend,
            target: config.target,
            channel_binding: (!config.channel_binding.is_empty())
                .then(|| sec_channel_bindings(&config.channel_binding)),
            network,
            complete: false,
        })
    }

    fn initialize(&mut self, input: &[u8]) -> Result<Vec<u8>, String> {
        let mut input = vec![SecurityBuffer::new(input.to_vec(), BufferType::Token)];
        if let Some(binding) = &self.channel_binding {
            input.push(SecurityBuffer::new(binding.clone(), BufferType::ChannelBindings));
        }
        let mut output = [SecurityBuffer::new(Vec::with_capacity(1024), BufferType::Token)];
        let flags = ClientRequestFlags::ALLOCATE_MEMORY
            | ClientRequestFlags::CONFIDENTIALITY
            | ClientRequestFlags::INTEGRITY
            | ClientRequestFlags::MUTUAL_AUTH;

        let result = match &mut self.backend {
            Backend::Ntlm(ntlm, handle) => {
                let mut builder = ntlm
                    .initialize_security_context()
                    .with_credentials_handle(handle)
                    .with_context_requirements(flags)
                    .with_target_data_representation(DataRepresentation::Native)
                    .with_input(&mut input)
                    .with_output(&mut output);
                builder.target_name = Some(&self.target);
                ntlm.initialize_security_context_impl(&mut builder)
                    .map_err(|e| e.to_string())?
                    .resolve_to_result()
            }
            Backend::Negotiate(negotiate, handle) => {
                let mut builder = negotiate
                    .initialize_security_context()
                    .with_credentials_handle(handle)
                    .with_context_requirements(flags)
                    .with_target_data_representation(DataRepresentation::Native)
                    .with_input(&mut input)
                    .with_output(&mut output);
                builder.target_name = Some(&self.target);
                let mut generator = negotiate
                    .initialize_security_context_impl(&mut builder)
                    .map_err(|e| e.to_string())?;
                let mut state = generator.start();
                loop {
                    match state {
                        GeneratorState::Suspended(request) => {
                            let reply = match &self.network {
                                Some(f) => network_request(f, request.protocol as u8, request.url.as_str(), &request.data),
                                None => Err("Kerberos needs a network function".to_owned()),
                            };
                            state = generator.resume(
                                reply.map_err(|e| sspi::Error::new(sspi::ErrorKind::NoAuthenticatingAuthority, e)),
                            );
                        }
                        GeneratorState::Completed(result) => break result,
                    }
                }
            }
        }
        .map_err(|e| e.to_string())?;

        match result.status {
            SecurityStatus::Ok => self.complete = true,
            SecurityStatus::ContinueNeeded => {}
            other => return Err(format!("unexpected login status {other:?}")),
        }
        Ok(std::mem::take(&mut output[0].buffer))
    }
}

/// A domain of its own wins, else DOMAIN\user and user@domain are read.
fn username(user: &str, domain: &str) -> Result<Username, String> {
    if !domain.is_empty() && !user.contains(['\\', '@']) {
        return Username::new(user, Some(domain)).map_err(|e| e.to_string());
    }
    Username::parse(user)
        .or_else(|_| Username::new(user, None))
        .map_err(|e| e.to_string())
}

/// SEC_CHANNEL_BINDINGS with only application data, the form SSPI takes.
fn sec_channel_bindings(data: &[u8]) -> Vec<u8> {
    const HEADER: u32 = 32;
    let mut out = vec![0; 24];
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(&HEADER.to_le_bytes());
    out.extend_from_slice(data);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(binding: &str) -> String {
        format!(
            r#"{{"username":"User","domain":"Domain","password":"Password","target":"HTTP/gw.test","channelBinding":{binding}}}"#
        )
    }

    /// The challenge from MS-NLMP 4.2.4.3, with NTLMv2.
    fn challenge() -> Vec<u8> {
        let mut out = b"NTLMSSP\0".to_vec();
        out.extend(2u32.to_le_bytes());
        out.extend([12, 0, 12, 0, 56, 0, 0, 0]);
        out.extend(0xe28a_8233u32.to_le_bytes());
        out.extend([0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]);
        out.extend([0; 8]);
        out.extend([36, 0, 36, 0, 68, 0, 0, 0]);
        out.extend([6, 0, 0x70, 0x17, 0, 0, 0, 0x0f]);
        out.extend("Server".encode_utf16().flat_map(u16::to_le_bytes));
        out.extend([2, 0, 12, 0]);
        out.extend("Domain".encode_utf16().flat_map(u16::to_le_bytes));
        out.extend([1, 0, 12, 0]);
        out.extend("Server".encode_utf16().flat_map(u16::to_le_bytes));
        out.extend([0; 4]);
        out
    }

    /// The MsvAvChannelBindings value in an NTLMv2 answer.
    fn binding_in(message: &[u8]) -> Option<Vec<u8>> {
        let at = message.windows(4).position(|w| w == [0x0a, 0, 0x10, 0])?;
        Some(message[at + 4..at + 20].to_vec())
    }

    #[test]
    fn ntlm_answers_a_challenge_with_the_channel_binding() {
        let mut auth = GatewayAuth::create(&config("[1,2,3]"), false, None).unwrap();
        let first = auth.initialize(&[]).unwrap();
        assert!(first.starts_with(b"NTLMSSP\0\x01"));
        assert!(!auth.complete);
        let last = auth.initialize(&challenge()).unwrap();
        assert!(last.starts_with(b"NTLMSSP\0\x03"));
        assert!(binding_in(&last).is_some_and(|b| b.iter().any(|b| *b != 0)));
    }

    #[test]
    fn negotiate_wraps_ntlm_when_no_kdc_is_set() {
        let mut auth = GatewayAuth::create(&config("[]"), true, None).unwrap();
        let first = auth.initialize(&[]).unwrap();
        assert_eq!(first[0], 0x60);
        assert!(first.windows(8).any(|w| w == b"NTLMSSP\0"));
    }

    #[test]
    fn a_broken_challenge_is_an_error() {
        for bad in [&b"NTLMSSP\0\x02"[..], &[0xff; 64], &challenge()[..60]] {
            let mut auth = GatewayAuth::create(&config("[]"), false, None).unwrap();
            auth.initialize(&[]).unwrap();
            assert!(auth.initialize(bad).is_err());
        }
    }

    #[test]
    fn usernames_keep_their_own_domain() {
        assert_eq!(username("user", "corp").unwrap().inner(), "corp\\user");
        assert_eq!(username("corp\\user", "other").unwrap().account_name(), "user");
        assert_eq!(username("user@corp.test", "other").unwrap().inner(), "user@corp.test");
        assert_eq!(username("user", "").unwrap().inner(), "user");
    }
}
