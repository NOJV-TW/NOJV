export interface HttpErrorOptions extends ErrorOptions {
  code?: string;
  data?: Record<string, unknown>;
}

export class HttpError extends Error {
  public readonly code: string | undefined;
  public readonly data: Record<string, unknown> | undefined;

  constructor(
    message: string,
    public readonly status: number,
    options?: HttpErrorOptions,
  ) {
    super(message, options);
    this.name = this.constructor.name;
    this.code = options?.code;
    this.data = options?.data;
  }
}

export class NotFoundError extends HttpError {
  constructor(message = "Not found.", options?: HttpErrorOptions) {
    super(message, 404, options);
  }
}

export class ConflictError extends HttpError {
  constructor(message = "Resource already exists.", options?: HttpErrorOptions) {
    super(message, 409, options);
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = "Forbidden.", options?: HttpErrorOptions) {
    super(message, 403, options);
  }
}

export class ValidationError extends HttpError {
  constructor(message = "Validation failed.", options?: HttpErrorOptions) {
    super(message, 400, options);
  }
}

export class IntegrityError extends HttpError {
  constructor(message = "Data integrity violation.") {
    super(message, 500);
  }
}

export class ConfigurationError extends HttpError {
  constructor(message = "Server configuration error.") {
    super(message, 500);
  }
}

export class ServiceUnavailableError extends HttpError {
  constructor(message = "Service unavailable.", options?: ErrorOptions) {
    super(message, 503, options);
  }
}

export class TooManyRequestsError extends HttpError {
  constructor(message = "Too many requests.", options?: HttpErrorOptions) {
    super(message, 429, options);
  }
}
