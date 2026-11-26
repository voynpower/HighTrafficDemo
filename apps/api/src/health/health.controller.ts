import { Controller, Get } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { RedisService } from "src/redis/redis.service";

// /api/health 엔드포인트 담당 컨트롤러
@Controller('health')
export class HealthController {
    // @Global() 전역 모듈로 등록된 PrismaService와 RedisService를 바로 주입받음
    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
    ) {}

    @Get()
    async check() {
        // Promise.all로 MYSQL과 REDIS 점검을 동시에(병렬로) 실행해 응답 지연 최소화
        const [mysqlStatus, redisStatus] = await Promise.all([
            // 1. MySql 연결 확인 (가장 가벼운 SELECT 1 query)
            this.prisma
                .$queryRaw`SELECT 1`
                .then(() => 'up' as const)
                .catch(() => 'down' as const),

            // 2. Reis 연결 확인 (PING 응답이 PONG인지 검사)
            this.redis.client
                .ping()
                .then((res) => (res === 'PONG' ? ('up' as const) : ('down' as const)))
                .catch(() => 'down' as const),
        ]);

        // 두 인프라 모두 'up'일 때만 전체 상태를 'ok'로 판정
        const isHealthy = mysqlStatus === 'up' && redisStatus === 'up';

        return {
            status: isHealthy ? 'ok' : 'degraded', // (degreaded - yomonlashgan)
            services: {
                mysql: mysqlStatus,
                redis: redisStatus,
            },
            uptimeSec: Math.floor(process.uptime()), // 서버 가동 시간(초)
            timeStamp: new Date().toISOString(),
        }
    }
}