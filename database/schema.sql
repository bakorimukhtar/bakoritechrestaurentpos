-- Restaurant POS Full Database Schema
-- Compatible with MySQL 8+ / MariaDB 10.4+ (XAMPP)

CREATE DATABASE IF NOT EXISTS `restaurant`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `restaurant`;

-- 1. Businesses (Restaurant Profile)
CREATE TABLE IF NOT EXISTS `businesses` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_name` VARCHAR(150) NOT NULL,
  `reg_number` VARCHAR(50) NOT NULL,
  `phone` VARCHAR(30) NOT NULL,
  `email` VARCHAR(150) DEFAULT NULL,
  `address` VARCHAR(300) NOT NULL,
  `logo_path` VARCHAR(255) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Users (Staff & Administrators)
CREATE TABLE IF NOT EXISTS `users` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `username` VARCHAR(50) NOT NULL,
  `first_name` VARCHAR(60) NOT NULL,
  `last_name` VARCHAR(60) NOT NULL,
  `phone` VARCHAR(30) NOT NULL,
  `email` VARCHAR(150) NOT NULL,
  `info` VARCHAR(500) DEFAULT NULL,
  `role` VARCHAR(40) NOT NULL DEFAULT 'admin',
  `password_hash` VARCHAR(255) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `last_login_at` TIMESTAMP NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_username` (`username`),
  UNIQUE KEY `uq_users_email` (`email`),
  KEY `idx_users_business` (`business_id`),
  CONSTRAINT `fk_users_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. POS Settings (Taxes, Receipts, Printers, Currency, Payment Methods)
CREATE TABLE IF NOT EXISTS `pos_settings` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `currency_symbol` VARCHAR(10) NOT NULL DEFAULT '₦',
  `currency_code` VARCHAR(10) NOT NULL DEFAULT 'NGN',
  `tax_name` VARCHAR(40) NOT NULL DEFAULT 'VAT',
  `tax_rate` DECIMAL(5,2) NOT NULL DEFAULT 7.50,
  `tax_inclusive` TINYINT(1) NOT NULL DEFAULT 0,
  `service_charge_rate` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `receipt_header` VARCHAR(300) DEFAULT NULL,
  `receipt_titles` TEXT DEFAULT NULL,
  `receipt_note_comment` VARCHAR(500) DEFAULT NULL,
  `receipt_note_align` ENUM('left','center','right') NOT NULL DEFAULT 'left',
  `receipt_note_size` ENUM('small','normal','large') NOT NULL DEFAULT 'normal',
  `receipt_footer` VARCHAR(500) NOT NULL DEFAULT 'Thank you for dining with us!',
  `receipt_foot_align` ENUM('left','center','right') NOT NULL DEFAULT 'center',
  `receipt_foot_size` ENUM('small','normal','large') NOT NULL DEFAULT 'normal',
  `printer_name` VARCHAR(120) DEFAULT NULL,
  `paper_width` ENUM('58mm','80mm') NOT NULL DEFAULT '80mm',
  `auto_print_receipt` TINYINT(1) NOT NULL DEFAULT 0,
  `kitchen_printer_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `payment_methods` VARCHAR(500) NOT NULL DEFAULT 'CASH,POS,TRANSFER',
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pos_settings_business` (`business_id`),
  CONSTRAINT `fk_pos_settings_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Menu Categories
CREATE TABLE IF NOT EXISTS `menu_categories` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `description` VARCHAR(300) DEFAULT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_menu_cat_biz_name` (`business_id`, `name`),
  KEY `idx_menu_cat_sort` (`business_id`, `sort_order`),
  CONSTRAINT `fk_menu_cat_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Menu Items
CREATE TABLE IF NOT EXISTS `menu_items` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `category_id` INT UNSIGNED DEFAULT NULL,
  `name` VARCHAR(150) NOT NULL,
  `sku` VARCHAR(50) DEFAULT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `cost_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `image_path` VARCHAR(255) DEFAULT NULL,
  `is_available` TINYINT(1) NOT NULL DEFAULT 1,
  `is_taxable` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_menu_items_business` (`business_id`, `is_available`),
  KEY `idx_menu_items_category` (`category_id`),
  CONSTRAINT `fk_menu_items_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_menu_items_category`
    FOREIGN KEY (`category_id`) REFERENCES `menu_categories` (`id`)
    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Dining Tables
CREATE TABLE IF NOT EXISTS `dining_tables` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `table_number` VARCHAR(30) NOT NULL,
  `name` VARCHAR(80) DEFAULT NULL,
  `section` VARCHAR(80) NOT NULL DEFAULT 'Main Hall',
  `capacity` SMALLINT UNSIGNED NOT NULL DEFAULT 4,
  `status` ENUM('available','occupied','reserved','cleaning') NOT NULL DEFAULT 'available',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_dining_tables_num` (`business_id`, `table_number`),
  KEY `idx_dining_tables_status` (`business_id`, `status`),
  CONSTRAINT `fk_dining_tables_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Orders / Sales
CREATE TABLE IF NOT EXISTS `orders` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `order_number` VARCHAR(40) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL DEFAULT 1,
  `checkout_key` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `checkout_hash` CHAR(64) CHARACTER SET ascii DEFAULT NULL,
  UNIQUE KEY `uq_orders_checkout` (`business_id`, `checkout_key`),
  `receipt_number` VARCHAR(40) DEFAULT NULL,
  `order_type` ENUM('dine_in','takeaway','delivery') NOT NULL DEFAULT 'dine_in',
  `table_id` INT UNSIGNED DEFAULT NULL,
  `customer_name` VARCHAR(120) DEFAULT NULL,
  `customer_phone` VARCHAR(30) DEFAULT NULL,
  `cashier_id` INT UNSIGNED NOT NULL,
  `status` ENUM('open','preparing','ready','served','completed','cancelled','partially_refunded','refunded') NOT NULL DEFAULT 'open',
  `payment_status` ENUM('unpaid','paid','partially_refunded','refunded','void') NOT NULL DEFAULT 'unpaid',
  `subtotal` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_type` ENUM('none','fixed','percent') NOT NULL DEFAULT 'none',
  `discount_value` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `tax_rate` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `tax_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `service_charge` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `paid_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `change_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(500) DEFAULT NULL,
  `opened_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `paid_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_orders_number` (`business_id`, `order_number`),
  UNIQUE KEY `uq_orders_receipt` (`business_id`, `receipt_number`),
  KEY `idx_orders_status` (`business_id`, `status`, `payment_status`),
  KEY `idx_orders_paid_at` (`business_id`, `paid_at`),
  KEY `idx_orders_biz_pay_date` (`business_id`, `payment_status`, `paid_at`),
  KEY `idx_orders_biz_open_date` (`business_id`, `payment_status`, `opened_at`),
  KEY `idx_orders_cashier_date` (`business_id`, `cashier_id`, `paid_at`),
  KEY `idx_orders_table` (`table_id`),
  KEY `idx_orders_cashier` (`cashier_id`),
  CONSTRAINT `fk_orders_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_orders_table`
    FOREIGN KEY (`table_id`) REFERENCES `dining_tables` (`id`)
    ON DELETE SET NULL,
  CONSTRAINT `fk_orders_cashier`
    FOREIGN KEY (`cashier_id`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Order Line Items
CREATE TABLE IF NOT EXISTS `order_items` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` INT UNSIGNED NOT NULL,
  `menu_item_id` INT UNSIGNED DEFAULT NULL,
  `item_name` VARCHAR(150) NOT NULL,
  `unit_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `quantity` INT UNSIGNED NOT NULL DEFAULT 1,
  `is_taxable` TINYINT(1) NOT NULL DEFAULT 1,
  `line_total` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(300) DEFAULT NULL,
  `status` ENUM('pending','preparing','ready','served','cancelled') NOT NULL DEFAULT 'pending',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_order_items_order` (`order_id`),
  KEY `idx_order_items_order_status` (`order_id`, `status`),
  KEY `idx_order_items_menu` (`menu_item_id`),
  CONSTRAINT `fk_order_items_order`
    FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_order_items_menu`
    FOREIGN KEY (`menu_item_id`) REFERENCES `menu_items` (`id`)
    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Order Payments (supports single & split payments)
CREATE TABLE IF NOT EXISTS `order_payments` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `order_id` INT UNSIGNED NOT NULL,
  `method` VARCHAR(60) NOT NULL DEFAULT 'CASH',
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `reference` VARCHAR(120) DEFAULT NULL,
  `processed_by` INT UNSIGNED NOT NULL,
  `paid_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_payments_order` (`order_id`),
  KEY `idx_payments_order_method` (`order_id`, `method`),
  KEY `idx_payments_biz_date` (`business_id`, `paid_at`),
  CONSTRAINT `fk_payments_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_payments_order`
    FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_payments_user`
    FOREIGN KEY (`processed_by`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Refunds
CREATE TABLE IF NOT EXISTS `refunds` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` INT UNSIGNED NOT NULL,
  `refund_number` VARCHAR(40) NOT NULL,
  `order_id` INT UNSIGNED NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `method` VARCHAR(60) NOT NULL DEFAULT 'CASH',
  `reason` VARCHAR(500) NOT NULL,
  `processed_by` INT UNSIGNED NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_refunds_number` (`business_id`, `refund_number`),
  KEY `idx_refunds_order` (`order_id`),
  KEY `idx_refunds_biz_date` (`business_id`, `created_at`),
  CONSTRAINT `fk_refunds_business`
    FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_refunds_order`
    FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_refunds_user`
    FOREIGN KEY (`processed_by`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Refund Line Items (optional item-level breakdown for partial/full refunds)
CREATE TABLE IF NOT EXISTS `refund_items` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `refund_id` INT UNSIGNED NOT NULL,
  `order_item_id` INT UNSIGNED DEFAULT NULL,
  `item_name` VARCHAR(150) NOT NULL,
  `quantity` INT UNSIGNED NOT NULL DEFAULT 1,
  `unit_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`id`),
  KEY `idx_refund_items_refund` (`refund_id`),
  CONSTRAINT `fk_refund_items_refund`
    FOREIGN KEY (`refund_id`) REFERENCES `refunds` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `fk_refund_items_order_item`
    FOREIGN KEY (`order_item_id`) REFERENCES `order_items` (`id`)
    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
