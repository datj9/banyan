import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { eq } from 'drizzle-orm';
import type { AppRole } from '@/hr/roles.decorator';
import { DB, type Db } from '@/db/db.module';
import { employees, users } from '@/db/schema';

interface JwtPayload {
  sub: string;
  email: string;
  role: AppRole;
  extraRoles?: AppRole[];
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(@Inject(DB) private readonly db: Db) {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) throw new Error('JWT_ACCESS_SECRET missing');
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: JwtPayload) {
    const [row] = await this.db
      .select({
        id: users.id,
        employeeActive: employees.active,
      })
      .from(users)
      .leftJoin(employees, eq(employees.id, users.employeeId))
      .where(eq(users.id, payload.sub))
      .limit(1);

    if (!row) throw new UnauthorizedException();
    if (row.employeeActive === false) {
      throw new UnauthorizedException('Account is disabled');
    }

    return {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
      extraRoles: payload.extraRoles ?? [],
    };
  }
}
