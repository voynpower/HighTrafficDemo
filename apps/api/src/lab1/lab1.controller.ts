import { Body, Controller, Get, Post } from "@nestjs/common";
import { SimulateCouponDto } from "./dto/simulate-coupon.dto";
import { LoadGeneratorService } from "./load-generator.service";

// /api/lab1 하위 endpoint를 담당하는 controller
@Controller('lab1')
export class Lab1Controller {
    constructor(private readonly loadGenerator: LoadGeneratorService) {}

    // POST /api/lab1/simulate - 선택한 동시성 전략으로 1,000명 동시 푹격 실행
    @Post('simulate')
    async simulate(@Body() dto: SimulateCouponDto) {
        return this.loadGenerator.runSimulation(dto);
    }

    // GET /api/lab1/benchmarks - 현제 세션이 전략별 누적 benchmark 조회
    @Get('benchmarks')
    getBenchmarks() {
        return this.loadGenerator.getBenchmarks();
    }

    // POST /api/lab1/reset - Lab 1 쿠폰 이벤트 발급 내역 benchmark 초기화
    @Post('reset')
    async reset() {
        return this.loadGenerator.resetAll();
    }
}