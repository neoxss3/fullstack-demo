import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { UserEntity } from '../mysql/schemas/user.entity';
import { AuthService } from './auth.service';
import { hashPassword } from './auth.util';

describe('AuthService', () => {
  let service: AuthService;
  let userRepository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    createQueryBuilder: jest.Mock;
  };

  beforeEach(async () => {
    userRepository = {
      findOne: jest.fn(),
      create: jest.fn((input) => input),
      save: jest.fn(async (input) => ({
        id: 1,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...input,
      })),
      createQueryBuilder: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: getRepositoryToken(UserEntity),
          useValue: userRepository,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'auth.tokenSecret') {
                return 'test-secret';
              }

              if (key === 'auth.tokenExpiresInSeconds') {
                return 3600;
              }

              return undefined;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('registers a new user and returns an access token', async () => {
    userRepository.findOne.mockResolvedValue(null);

    const result = await service.register({
      firstName: 'John',
      lastName: 'Doe',
      email: 'John.Doe@Example.com',
      password: 'secret123',
      money: '50',
    });

    expect(result.user.email).toBe('john.doe@example.com');
    expect(result.accessToken.split('.')).toHaveLength(3);
    expect(userRepository.save).toHaveBeenCalledTimes(1);

    const savedUser = userRepository.save.mock.calls[0][0];
    expect(savedUser.passwordHash).toEqual(expect.any(String));
    expect(savedUser.passwordHash).not.toBe('secret123');
  });

  it('rejects duplicate email during register', async () => {
    userRepository.findOne.mockResolvedValue({
      id: 99,
      email: 'john.doe@example.com',
    });

    await expect(
      service.register({
        firstName: 'John',
        lastName: 'Doe',
        email: 'john.doe@example.com',
        password: 'secret123',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('logs in with valid credentials', async () => {
    const passwordHash = await hashPassword('secret123');
    const queryBuilder = {
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue({
        id: 1,
        email: 'john.doe@example.com',
        firstName: 'John',
        lastName: 'Doe',
        passwordHash,
        money: '50',
        isActive: true,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
    };

    userRepository.createQueryBuilder.mockReturnValue(queryBuilder);

    const result = await service.login({
      email: 'John.Doe@Example.com',
      password: 'secret123',
    });

    expect(result.user.email).toBe('john.doe@example.com');
    expect(result.accessToken.split('.')).toHaveLength(3);
    expect(queryBuilder.where).toHaveBeenCalledWith('user.email = :email', {
      email: 'john.doe@example.com',
    });
  });

  it('rejects invalid password during login', async () => {
    const passwordHash = await hashPassword('secret123');
    const queryBuilder = {
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue({
        id: 1,
        email: 'john.doe@example.com',
        firstName: 'John',
        lastName: 'Doe',
        passwordHash,
        money: '50',
        isActive: true,
      }),
    };

    userRepository.createQueryBuilder.mockReturnValue(queryBuilder);

    await expect(
      service.login({
        email: 'john.doe@example.com',
        password: 'wrong-password',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
