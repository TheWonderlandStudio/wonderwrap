/**
 * Error types used across WonderWrap. Every error carries a stable `code` and
 * an optional `hint` so the CLI can print actionable messages.
 */
export class WonderWrapError extends Error {
  constructor(message, { code = 'WONDERWRAP_ERROR', hint, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = this.constructor.name;
    this.code = code;
    this.hint = hint;
  }
}

export class ConfigError extends WonderWrapError {
  constructor(message, options = {}) {
    super(message, { code: 'CONFIG_ERROR', ...options });
  }
}

export class UsageError extends WonderWrapError {
  constructor(message, options = {}) {
    super(message, { code: 'USAGE_ERROR', ...options });
  }
}

export class ToolchainError extends WonderWrapError {
  constructor(message, options = {}) {
    super(message, { code: 'TOOLCHAIN_ERROR', ...options });
  }
}

export class SetupRequiredError extends ToolchainError {
  constructor(message, options = {}) {
    super(message, { code: 'SETUP_REQUIRED', ...options });
  }
}

export class BuildError extends WonderWrapError {
  constructor(message, options = {}) {
    super(message, { code: 'BUILD_ERROR', ...options });
  }
}

export class UnsupportedHostError extends WonderWrapError {
  constructor(message, options = {}) {
    super(message, { code: 'UNSUPPORTED_HOST', ...options });
  }
}

export class CancelledError extends WonderWrapError {
  constructor(message = 'Cancelled.') {
    super(message, { code: 'CANCELLED' });
  }
}
