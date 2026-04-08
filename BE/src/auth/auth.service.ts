import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { UserEntity } from '../mysql/schemas/user.entity';
import { QueryFailedError, Repository } from 'typeorm';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { hashPassword, signAccessToken, verifyPassword } from './auth.util';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly configService: ConfigService,
  ) {}

  async register(registerDto: RegisterDto) {
    const normalizedEmail = this.normalizeEmail(registerDto.email);
    const existingUser = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });

    if (existingUser) {
      throw new ConflictException('Email already exists');
    }

    const user = this.userRepository.create({
      email: normalizedEmail,
      firstName: registerDto.firstName.trim(),
      lastName: registerDto.lastName.trim(),
      passwordHash: await hashPassword(registerDto.password),
      money: registerDto.money ?? '0',
      isActive: true,
    });

    const savedUser = await this.saveUser(user);
    return this.buildAuthResponse(savedUser);
  }

  async login(loginDto: LoginDto) {
    const normalizedEmail = this.normalizeEmail(loginDto.email);
    const user = await this.findUserForAuthentication(normalizedEmail);

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await verifyPassword(
      loginDto.password,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('User is inactive');
    }

    return this.buildAuthResponse(user);
  }

  private async findUserForAuthentication(
    email: string,
  ): Promise<UserEntity | null> {
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email })
      .getOne();
  }

  private async saveUser(user: UserEntity): Promise<UserEntity> {
    try {
      return await this.userRepository.save(user);
    } catch (error) {
      if (this.isDuplicateEmailError(error)) {
        throw new ConflictException('Email already exists');
      }

      throw error;
    }
  }

  private buildAuthResponse(user: UserEntity) {
    return {
      accessToken: signAccessToken(
        {
          sub: user.id,
          email: user.email,
        },
        this.getTokenSecret(),
        this.getTokenExpiresInSeconds(),
      ),
      user: this.serializeUser(user),
    };
  }

  private serializeUser(user: UserEntity) {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      money: user.money,
      isActive: user.isActive,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private getTokenSecret(): string {
    return (
      this.configService.get<string>('auth.tokenSecret') ??
      'fullstack-mastery-secret-key'
    );
  }

  private getTokenExpiresInSeconds(): number {
    return Number(
      this.configService.get<number>('auth.tokenExpiresInSeconds') ?? 86400,
    );
  }

  private isDuplicateEmailError(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) {
      return false;
    }

    const driverError = (
      error as QueryFailedError & {
        driverError?: {
          code?: string;
          errno?: number;
        };
      }
    ).driverError;

    return driverError?.code === 'ER_DUP_ENTRY' || driverError?.errno === 1062;
  }
}
