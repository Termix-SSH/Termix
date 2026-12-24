import { getErrorMessage } from "../utils/error-message.js";
import { FieldCrypto } from "./field-crypto.js";
import { databaseLogger } from "../logging/logger.js";

export class LazyFieldEncryption {
  private static readonly LEGACY_FIELD_NAME_MAP: Record<string, string> = {
    key_password: "keyPassword",
    sudo_password: "sudoPassword",
    socks5_password: "socks5Password",
    private_key: "privateKey",
    public_key: "publicKey",
    password_hash: "passwordHash",
    totp_secret: "totpSecret",
    totp_backup_codes: "totpBackupCodes",

    keyPassword: "key_password",
    sudoPassword: "sudo_password",
    socks5Password: "socks5_password",
    privateKey: "private_key",
    publicKey: "public_key",
    passwordHash: "password_hash",
    totpSecret: "totp_secret",
    totpBackupCodes: "totp_backup_codes",
  };

  static isPlaintextField(value: string): boolean {
    if (!value) return false;

    try {
      const parsed = JSON.parse(value);
      if (
        parsed &&
        typeof parsed === "object" &&
        parsed.data &&
        parsed.iv &&
        parsed.tag &&
        parsed.salt &&
        parsed.recordId
      ) {
        return false;
      }
      return true;
    } catch {
      return true;
    }
  }

  /**
   * `anyRecord` opens a value under the record id it carries. Only upgrade
   * code reading retired columns uses it; everything else must match.
   */
  static safeGetFieldValue(
    fieldValue: string,
    userKEK: Buffer,
    recordId: string,
    fieldName: string,
    options: { anyRecord?: boolean } = {},
  ): string {
    if (!fieldValue) return "";
    const open = (name: string) =>
      options.anyRecord
        ? FieldCrypto.decryptSealedField(fieldValue, userKEK, name)
        : FieldCrypto.decryptField(fieldValue, userKEK, recordId, name);

    if (this.isPlaintextField(fieldValue)) {
      return fieldValue;
    } else {
      try {
        return open(fieldName);
      } catch (error) {
        const legacyFieldName = this.LEGACY_FIELD_NAME_MAP[fieldName];
        if (legacyFieldName) {
          try {
            return open(legacyFieldName);
          } catch {
            // expected - legacy decryption may fail, try other methods
          }
        }

        const sensitiveFields = [
          "totpSecret",
          "totpBackupCodes",
          "password",
          "key",
          "keyPassword",
          "sudoPassword",
          "socks5Password",
          "privateKey",
          "publicKey",
        ];

        if (sensitiveFields.includes(fieldName)) {
          return "";
        }

        databaseLogger.error("Failed to decrypt field", error, {
          operation: "lazy_encryption_decrypt_failed",
          recordId,
          fieldName,
          error: getErrorMessage(error),
        });
        throw error;
      }
    }
  }

  /**
   * The value as it should be stored: plaintext and values sealed under an old
   * field name come back sealed, anything else as it was.
   */
  static sealField(
    value: string,
    userKEK: Buffer,
    recordId: string,
    fieldName: string,
  ): string {
    if (this.isPlaintextField(value)) {
      return FieldCrypto.encryptField(value, userKEK, recordId, fieldName);
    }
    const opensAs = (name: string): string | null => {
      try {
        return FieldCrypto.decryptField(value, userKEK, recordId, name);
      } catch {
        return null;
      }
    };
    if (opensAs(fieldName) !== null) return value;
    const legacyName = this.LEGACY_FIELD_NAME_MAP[fieldName];
    const plain = legacyName ? opensAs(legacyName) : null;
    return plain === null
      ? value
      : FieldCrypto.encryptField(plain, userKEK, recordId, fieldName);
  }
}
