import os
import time
from statistics import median

import psycopg2
from psycopg2.extras import execute_values

DB_CONFIG = {
    "host": os.getenv("DB_HOST", "localhost"),
    "port": os.getenv("DB_PORT", "5432"),
    'database': os.getenv('DB_NAME', 'watering'),
    'user': os.getenv('DB_USER', 'app_user'),
    'password': os.getenv('DB_PASSWORD', 'AppPassword123!')
}

RECORDS = 1_000
BATCH_SIZE = 100
RUNS = 5
WARMUP_RUNS = 2

CREATE_TABLE_SQL = """
DROP TABLE IF EXISTS sensor_readings_benchmark;
CREATE TABLE sensor_readings_benchmark (
    id BIGSERIAL PRIMARY KEY,
    sensor_id INTEGER NOT NULL,
    temperature NUMERIC(5, 2) NOT NULL,
    humidity NUMERIC(5, 2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
"""

INSERT_ONE_SQL = """
INSERT INTO sensor_readings_benchmark (sensor_id, temperature, humidity)
VALUES (%s, %s, %s);
"""


def get_connection():
    return psycopg2.connect(**DB_CONFIG)


def insert_rows_one_by_one(rows):
    with get_connection() as connection, connection.cursor() as cursor:
        for row in rows:
            cursor.execute(INSERT_ONE_SQL, row)


def insert_rows_by_batch(rows):
    with get_connection() as connection, connection.cursor() as cursor:
        execute_values(
            cursor,
            """
                INSERT INTO sensor_readings_benchmark
                (sensor_id, temperature, humidity)
                VALUES %s
                """,
            rows,
            page_size=BATCH_SIZE,
        )


def make_rows(count):
    return [
        (1, 20.5, 60.0)
        for _ in range(count)
    ]


def measure(func, rows):
    for _ in range(WARMUP_RUNS):
        func(rows)

    results = []
    for _ in range(RUNS):
        start = time.perf_counter()
        func(rows)
        results.append(time.perf_counter() - start)

    return median(results)


def main():
    rows = make_rows(RECORDS)

    with get_connection() as connection, connection.cursor() as cursor:
        cursor.execute(CREATE_TABLE_SQL)

    baseline_time = measure(insert_rows_one_by_one, rows)
    batch_time = measure(insert_rows_by_batch, rows)

    improvement = (baseline_time - batch_time) / baseline_time * 100

    print("P5-P7. Пакетная запись в PostgreSQL")
    print(f"Записей: {RECORDS}")
    print(f"Размер пакета: {BATCH_SIZE}")
    print(f"Базовая линия, по 1 записи: {baseline_time:.4f} сек")
    print(f"Пакетная запись execute_values: {batch_time:.4f} сек")
    print(f"Ускорение: {baseline_time / batch_time:.2f}x")
    print(f"Сокращение времени: {improvement:.2f}%")

    if improvement > 30:
        print("Гипотеза подтверждена: ускорение более 30%.")
    else:
        print("Гипотеза опровергнута: ускорение не превысило 30%.")


if __name__ == "__main__":
    main()