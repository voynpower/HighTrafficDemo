import {Global, Module} from '@nestjs/common'
import { RedisService } from './redis.service'

// @Global(): 앱 전역에서 RedisService를 바로 주입받아 쓸 수 있도록 선언
@Global()
@Module({
    providers: [RedisService],
    exports: [RedisService],
})
export class RedisModule {}