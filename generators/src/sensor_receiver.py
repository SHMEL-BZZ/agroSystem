import json
import socket
import struct
import sys
from datetime import date

import psycopg2
from config import get_db_config

HOST, PORT = '127.0.0.1', 65432
MAX_SIZE = 1024 * 1024  # 1 MB

def recv_exact(sock, n):
    """Читает ровно n байт. Возвращает None при штатном EOF."""
    data = b''
    while len(data) < n:
        chunk = sock.recv(n - len(data))
        if not chunk:
            if len(data) == 0:
                return None # Штатный конец потока (EOF) перед началом кадра
            raise ConnectionError("Обрыв соединения посреди кадра")
        data += chunk
    return data

def save_to_database(cursor, data: dict):
    """Копия твоей логики сохранения в БД"""
    query = """
        INSERT INTO ежедневные_условия 
        (id_клапана, дата, температура_по_дню, погода, ср_влажность, ср_электропроводность, ср_ph)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (id_клапана, дата) DO UPDATE SET
            температура_по_дню = EXCLUDED.температура_по_дню,
            погода = EXCLUDED.погода,
            ср_влажность = EXCLUDED.ср_влажность,
            ср_электропроводность = EXCLUDED.ср_электропроводность,
            ср_ph = EXCLUDED.ср_ph;
    """
    cursor.execute(query, (
        data['valve_id'], date.today(), data['temp'], data['weather'],
        data['humidity'], data['ec'], data['ph']
    ))

def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

    print(f"Приемник запущен. Ожидание на {HOST}:{PORT}...")
    
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((HOST, PORT))
        s.listen(1)
        
        conn, addr = s.accept()
        print(f"Подключено: {addr}")
        
        # Подключение к БД (внешний ресурс)
        db_conn = None
        try:
            db_conn = psycopg2.connect(**get_db_config())
            cursor = db_conn.cursor()
        except psycopg2.OperationalError as e:
            print(f"[ОШИБКА P5] Отказ получения ресурса (БД недоступна): {e}", file=sys.stderr)
            # В реальной ситуации здесь можно реализовать деградацию (сохранение в файл)
            conn.close()
            sys.exit(1)

        try:
            with conn:
                while True:
                    header = recv_exact(conn, 4)
                    if header is None:
                        print("Штатный EOF: передающая сторона закрыла поток.")
                        break
                        
                    length = struct.unpack('!I', header)[0]
                    if length > MAX_SIZE:
                        print("Ошибка: превышение размера кадра. Разрыв.")
                        break
                        
                    payload = recv_exact(conn, length)
                    if payload is None:
                        raise ConnectionError("Обрыв соединения посреди тела кадра")
                        
                    data = json.loads(payload.decode('utf-8'))
                    print(f"Получен кадр: {data}")
                    
                    # Запись в БД
                    save_to_database(cursor, data)
                    db_conn.commit()
                    print(f"Сохранено в БД для клапана {data['valve_id']}")

        except (ConnectionError, json.JSONDecodeError) as e:
            print(f"Ошибка обмена: {e}")
        except psycopg2.Error as e:
            print(f"[ОШИБКА P5] Ошибка во время работы с БД: {e}")
            if db_conn:
                db_conn.rollback()
        finally:
            if db_conn:
                cursor.close()
                db_conn.close()
                print("Соединение с БД закрыто.")
            print("Приемник завершил работу.")

if __name__ == "__main__":
    main()