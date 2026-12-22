import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** worker 는 v1 호환으로 받기만 한다 (누구인지는 접속 키로 정한다) */
class WorkerBody {
  @IsOptional() @IsString() @Length(1, 60) worker?: string;
}

export class HeartbeatDto extends WorkerBody {
  @IsOptional() @IsIn(['browser', 'ai']) kind?: 'browser' | 'ai';
  @IsOptional() @IsString() @MaxLength(30) version?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) running?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) concurrency?: number;
  /** 프로필 수 또는 프로필 이름 목록 (v1) */
  @IsOptional() profiles?: number | string[];
  @IsOptional() @IsObject() disk?: { usedGb?: number; totalGb?: number };
  @IsOptional() @IsObject() subscription?: { label?: string; limitedUntil?: string | null };
}

export class LeaseDto extends WorkerBody {
  @IsArray() @ArrayMaxSize(60) @IsString({ each: true }) kinds!: string[];
  @IsOptional() @IsInt() @Min(1) @Max(10) max?: number;
}

export class DoneDto extends WorkerBody {
  @IsOptional() @IsObject() result?: Record<string, unknown>;
}

export class FailDto extends WorkerBody {
  @IsString() @MaxLength(1000) error!: string;
  @IsOptional() @IsBoolean() retry?: boolean;
  @IsOptional() @IsBoolean() needsLogin?: boolean;
  /** data URL(png) 또는 주소 */
  @IsOptional() @IsString() @MaxLength(4_000_000) screenshot?: string;
}

export class SessionDto extends WorkerBody {
  @IsString() @Length(1, 60) connectionId!: string;
  /** Playwright storageState (JSON 문자열 또는 객체) */
  @Allow() state!: unknown;
}

export class ChallengeDto extends WorkerBody {
  @IsIn(['approve', 'code', 'captcha']) type!: 'approve' | 'code' | 'captcha';
  @IsOptional() @IsString() @MaxLength(1_000_000) image?: string;
  @IsOptional() @IsString() @MaxLength(300) message?: string;
}

export class AiLeaseDto extends WorkerBody {
  @IsOptional() @IsInt() @Min(1) @Max(5) max?: number;
}

export class AiFileDto extends WorkerBody {
  @IsInt() @Min(0) @Max(20) i!: number;
}

export class AiDoneDto extends WorkerBody {
  @IsString() @MaxLength(100_000) text!: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsObject() usage?: { input?: number; output?: number; cache?: number; cacheWrite?: number; costUsd?: number; ms?: number };
}

export class AiFailDto extends WorkerBody {
  @IsString() @MaxLength(1000) error!: string;
  @IsOptional() @IsBoolean() retry?: boolean;
}
