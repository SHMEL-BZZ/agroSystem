import socket
import struct
import json
import random
import time
import argparse
import sys

# Копируем твои константы
SCENARIOS = {
    1: {'name': 'Лето', 'temp_range': (25, 35), 'humidity_range': (50, 70), 'ec_range': (2.0, 2.8), 'ph_range': (6.0, 6.5), 'weather': ['солнечно', 'солнечно', 'солнечно', 'облачно', 'жара']},
    2: {'name': 'Осень / Весна', 'temp_range': (15, 25), 'humidity_range': (60, 80), 'ec_range': (1.8, 2.4), 'ph_range': (5.8, 6.3), 'weather': ['облачно', 'переменная облачность', 'дождь', 'солнечно', 'пасмурно']},
    3: {'name': 'Тестовый режим', 'temp_range': (20, 30), 'humidity_range': (55, 75), 'ec_range': (1.8, 2.6), 'ph_range': (5.8, 6.4), 'weather': ['солнечно', 'облачно', 'дождь']}
}

VALVE_OFFSETS = {
    1: {'temp': +1, 'humidity': -2, 'ec': +0.1, 'ph': +0.1},
    2: {'temp': +2, 'humidity': -5, 'ec': -0.1, 'ph': +0.2},
    3: {'temp': +3, 'humidity': -3, 'ec': +0.2, 'ph': -0.1},
    4: {'temp': -1, 'humidity': +3, 'ec': -0.1, 'ph': +0.1},
}

def generate_sensor_data(valve_id: int, scenario_config: dict) -> dict:
    temp_min, temp_max = scenario_config['temp_range']
    hum_min, hum_max = scenario_config['humidity_range']
    ec_min, ec_max = scenario_config['ec_range']
    ph_min, ph_max = scenario_config['ph_range']
    
    temp = random.uniform(temp_min, temp_max)
    humidity = random.uniform(hum_min, hum_max)
    ec = random.uniform(ec_min, ec_max)
    ph = random.uniform(ph_min, ph_max)
    
    offset = VALVE_OFFSETS.get(valve_id, {'temp': 0, 'humidity': 0, 'ec': 0, 'ph': 0})
    temp += offset['temp']
    humidity += offset['humidity']
    ec += offset['ec']
    ph += offset['ph']
    
    temp = max(0, min(45, temp))
    humidity = max(20, min(95, humidity))
    ec = max(0.5, min(5.0, ec))
    ph = max(4.5, min(8.0, ph))
    
    weather = random.choice(scenario_config['weather'])
    
    return {
        'valve_id': valve_id,
        'temp': round(temp, 1),
        'humidity': round(humidity, 1),
        'ec': round(ec, 2),
        'ph': round(ph, 2),
        'weather': weather
    }

def send_frame(sock, data: dict):
    """Формирует кадр (4 байта длины + JSON) и отправляет его"""
    payload = json.dumps(data, ensure_ascii=False).encode('utf-8')
    header = struct.pack('!I', len(payload))
    sock.sendall(header + payload)

def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

    parser = argparse.ArgumentParser()
    parser.add_argument('--scenario', type=int, choices=[1, 2, 3], default=1)
    args = parser.parse_args()

    scenario_config = SCENARIOS[args.scenario]
    print(f"Передатчик запущен в режиме: {scenario_config['name']}")

    HOST, PORT = '127.0.0.1', 65432

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.connect((HOST, PORT))
        print("Подключено к приемнику.")
        
        for valve_id in VALVE_OFFSETS.keys():
            data = generate_sensor_data(valve_id, scenario_config)
            send_frame(s, data)
            print(f"Отправлен кадр для клапана {valve_id}: {data}")
            time.sleep(1) # Пауза для наглядности в логах
            
    print("Передатчик завершил работу (закрытие сокета / EOF).")

if __name__ == "__main__":
    main()