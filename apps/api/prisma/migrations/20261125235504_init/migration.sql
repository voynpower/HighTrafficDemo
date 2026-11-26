-- CreateTable
CREATE TABLE `coupon_events` (
    `id` VARCHAR(36) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `total_stock` INTEGER NOT NULL,
    `remaining_stock` INTEGER NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `coupon_issues` (
    `id` VARCHAR(36) NOT NULL,
    `event_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `simulation_id` VARCHAR(36) NOT NULL,
    `strategy` ENUM('NAIVE', 'OPTIMISTIC', 'PESSIMISTIC', 'REDIS_LUA', 'BULLMQ_QUEUE') NOT NULL,
    `issued_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `coupon_issues_simulation_id_idx`(`simulation_id`),
    UNIQUE INDEX `coupon_issues_event_id_user_id_key`(`event_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_records` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_no` VARCHAR(32) NOT NULL,
    `customer_email` VARCHAR(120) NOT NULL,
    `product_name` VARCHAR(120) NOT NULL,
    `category` VARCHAR(50) NOT NULL,
    `amount` INTEGER NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `region` VARCHAR(30) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `order_records_order_no_key`(`order_no`),
    INDEX `order_records_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `webhook_logs` (
    `id` VARCHAR(36) NOT NULL,
    `idempotency_key` VARCHAR(128) NOT NULL,
    `payment_id` VARCHAR(64) NOT NULL,
    `amount` INTEGER NOT NULL,
    `status` ENUM('PENDING', 'PROCESSING', 'RETRYING', 'COMPLETED', 'DLQ') NOT NULL DEFAULT 'PENDING',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `max_attempts` INTEGER NOT NULL DEFAULT 3,
    `last_error` TEXT NULL,
    `next_retry_at` DATETIME(3) NULL,
    `processed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `webhook_logs_idempotency_key_key`(`idempotency_key`),
    INDEX `webhook_logs_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `coupon_issues` ADD CONSTRAINT `coupon_issues_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `coupon_events`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
