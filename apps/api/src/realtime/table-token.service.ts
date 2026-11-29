import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { loadEnv } from '../config/env';

export interface TableTokenPayload {
  typ: 'table';
  sid: string; // table session id
  rid: string; // restaurant id
  tid: string; // table id
}

/** Signs/verifies the customer's table-session token (separate secret from staff tokens). */
@Injectable()
export class TableTokenService {
  private readonly env = loadEnv();

  constructor(private readonly jwt: JwtService) {}

  sign(payload: Omit<TableTokenPayload, 'typ'>): Promise<string> {
    return this.jwt.signAsync(
      { ...payload, typ: 'table' },
      {
        secret: this.env.TABLE_SESSION_SECRET,
        expiresIn: this.env.TABLE_SESSION_TTL_HOURS * 3600,
        algorithm: 'HS256',
      },
    );
  }

  async verify(token: string): Promise<TableTokenPayload> {
    try {
      const p = await this.jwt.verifyAsync<TableTokenPayload>(token, {
        secret: this.env.TABLE_SESSION_SECRET,
        algorithms: ['HS256'],
      });
      if (p.typ !== 'table' || !p.sid || !p.rid || !p.tid) throw new Error('bad token');
      return p;
    } catch {
      throw new UnauthorizedException({
        code: 'TABLE_SESSION_INVALID',
        message: 'Your table session has ended. Please scan the table QR code again.',
      });
    }
  }
}
