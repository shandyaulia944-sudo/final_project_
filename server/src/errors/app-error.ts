export type ValidationErrors = Record<string, string[]>;

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly errors?: ValidationErrors;

  constructor(status: number, code: string, message: string, errors?: ValidationErrors) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (errors) {
      this.errors = errors;
    }
  }

  static unauthenticated(message = 'Silakan login terlebih dahulu.'): AppError {
    return new AppError(401, 'UNAUTHENTICATED', message);
  }

  static forbidden(message = 'Anda tidak berwenang melakukan tindakan ini.'): AppError {
    return new AppError(403, 'FORBIDDEN', message);
  }

  static notFound(message = 'Resource tidak ditemukan.'): AppError {
    return new AppError(404, 'NOT_FOUND', message);
  }

  static validation(message: string, errors?: ValidationErrors): AppError {
    return new AppError(422, 'VALIDATION_ERROR', message, errors);
  }

  static conflict(code: string, message: string): AppError {
    return new AppError(409, code, message);
  }

  static internal(message = 'Terjadi kesalahan pada server.'): AppError {
    return new AppError(500, 'INTERNAL_ERROR', message);
  }
}
