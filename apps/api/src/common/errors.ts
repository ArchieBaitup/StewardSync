import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from "@nestjs/common";
import { IntegrationError } from "@stewardsync/integrations";
import type { Response } from "express";

const STATUS: Record<string, number> = {
  not_found: 404,
  conflict: 409,
  gone: 410,
  bad_request: 400,
  exists: 409,
  not_connected: 409,
  not_configured: 409,
  write_disabled: 409,
  exchange_disabled: 409,
  no_initial_domain: 409,
  suspended: 423,
};

/**
 * Integration errors carry messages written for administrators, so they're
 * passed through. Their HTTP status comes from the error code; an upstream
 * failure (CharitySuite, Microsoft, Google) is a 502.
 */
@Catch(IntegrationError)
export class IntegrationErrorFilter implements ExceptionFilter {
  private readonly log = new Logger("Integration");

  catch(err: IntegrationError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status = STATUS[err.code] ?? 502;
    if (status >= 500) this.log.warn(`${err.code}: ${err.message}`);
    res.status(status).json({ statusCode: status, code: err.code, message: err.message });
  }
}

export { HttpException };
