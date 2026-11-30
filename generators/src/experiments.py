import multiprocessing
import random
import threading
import time
from statistics import median


def cpu_task(n):
    res = 0
    for _ in range(n):
        res += random.random() * 10
    return res

def run_cpu_sequential(iterations=4, n=100000):
    print("Запуск последовательной версии (CPU)...")
    start = time.time()
    for _ in range(iterations):
        cpu_task(n)
    return time.time() - start

def run_cpu_parallel(iterations=4, n=100000):
    print("Запуск параллельной версии на процессах (CPU)...")
    start = time.time()
    with multiprocessing.Pool(processes=iterations) as pool:
        pool.starmap(cpu_task, [(n,)] * iterations)
    return time.time() - start


def io_task(delay=0.05):
    time.sleep(delay) 

def run_io_sync(iterations=20):
    print("Запуск синхронной версии (I/O)...")
    start = time.time()
    for _ in range(iterations):
        io_task()
    return time.time() - start

def run_io_concurrent(iterations=20):
    print("Запуск конкурентной версии на потоках (I/O)...")
    start = time.time()
    threads = []
    for _ in range(iterations):
        t = threading.Thread(target=io_task)
        threads.append(t)
        t.start()
    for t in threads:
        t.join()
    return time.time() - start

# --- ЭКСПЕРИМЕНТ 3: Состояние гонки (P4) ---
shared_counter = 0
lock = threading.Lock()

def race_task_bad(iterations=10000):
    global shared_counter
    for _ in range(iterations):
        # Чтение, изменение, запись. time.sleep расширяет окно гонки.
        temp = shared_counter
        time.sleep(0.00001) 
        shared_counter = temp + 1

def race_task_good(iterations=10000):
    global shared_counter
    for _ in range(iterations):
        with lock: # Синхронизация
            temp = shared_counter
            time.sleep(0.00001)
            shared_counter = temp + 1

def run_race_experiment(use_lock=False):
    global shared_counter
    shared_counter = 0
    threads = []
    task_func = race_task_good if use_lock else race_task_bad
    
    for _ in range(4): # 4 потока
        t = threading.Thread(target=task_func)
        threads.append(t)
        t.start()
        
    for t in threads:
        t.join()
    
    expected = 40000 # 4 потока * 10000 итераций
    return expected, shared_counter


RUNS = 5
WARMUP_RUNS = 2


def measure(func, *args):
    for _ in range(WARMUP_RUNS):
        func(*args)

    results = []
    for _ in range(RUNS):
        results.append(func(*args))

    return median(results)


RUNS = 5
WARMUP_RUNS = 2


def measure(func, *args):
    for _ in range(WARMUP_RUNS):
        func(*args)

    results = []
    for _ in range(RUNS):
        results.append(func(*args))

    return median(results)


if __name__ == "__main__":
    print("--- CPU ---")
    t1 = measure(run_cpu_sequential)
    t2 = measure(run_cpu_parallel)

    print(f"T1 (последовательный): {t1:.4f} сек")
    print(f"T2 (параллельный): {t2:.4f} сек")
    print(f"Ускорение S: {t1 / t2:.4f}")
    print(f"Эффективность E: {(t1 / t2) / 4 * 100:.2f}%\n")

    print("--- I/O ---")
    t3 = measure(run_io_sync)
    t4 = measure(run_io_concurrent)

    print(f"Синхронный: {t3:.4f} сек")
    print(f"Конкурентный: {t4:.4f} сек")
    print(f"Ускорение: {t3 / t4:.2f}x\n")

    print("--- Race Condition ---")
    exp_bad, act_bad = run_race_experiment(use_lock=False)
    exp_good, act_good = run_race_experiment(use_lock=True)

    print(f"Без блокировки: ожидалось {exp_bad}, получено {act_bad} (Гонка!)")
    print(f"С блокировкой: ожидалось {exp_good}, получено {act_good} (Успех)")