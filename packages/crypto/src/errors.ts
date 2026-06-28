/** Thrown when the master encryption key is missing, malformed, or weak. */
export class CryptoConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoConfigError';
    Object.setPrototypeOf(this, CryptoConfigError.prototype);
  }
}

/**
 * Thrown when decryption fails. The message is intentionally generic and never
 * reveals key material or whether the failure was a bad tag vs. bad key, to
 * avoid leaking oracle information.
 */
export class DecryptionError extends Error {
  constructor(
    message = 'Decryption failed: data is corrupt, tampered with, or the wrong key was used',
  ) {
    super(message);
    this.name = 'DecryptionError';
    Object.setPrototypeOf(this, DecryptionError.prototype);
  }
}
