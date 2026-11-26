import {
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import Redis from 'ioredis'

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
    // Nestjs 내장 로거 (콘솔에 [ReisService] 태그로 깔끔하게 로그 출력)
    private readonly logger  = new Logger(RedisService.name);
    public readonly client: Redis;

    constructor(private readonly configService: ConfigService) {
        this.client = new Redis({
            host: this.configService.get
                <string>('REDIS_HOST', '127.0.0.1'),
            port: Number(this.configService.get
                <string>('REDIS_PORT', '6379')),
            maxRetriesPerRequest: null,
        });
    }

    async onModuleInit() {
        const pong = await this.client.ping();
        this.logger.log(`✅ Redis connected (${pong})`)
    }
    async onModuleDestroy() {
        await this.client.quit();
        this.logger.log('🔌 Redis disconnected');
    }
}