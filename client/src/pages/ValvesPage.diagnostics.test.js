import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import ValvesPage from './ValvesPage';
import { valvesApi, greenhousesApi } from '../http';
import { injectRejectedCall, makeNetworkError } from '../testSupport/valvesFaultInjection';

jest.mock('../http', () => ({
    valvesApi: {
        getAll: jest.fn(),
        linkGreenhouse: jest.fn(),
        unlinkGreenhouse: jest.fn(),
    },
    greenhousesApi: {
        getAll: jest.fn(),
    },
}));

const valves = [
    { id: 1, model: 'PGV-101' },
    { id: 2, model: 'PGV-202' },
];

const greenhouses = [
    { id: 10, name: 'Блок А', valves: [{ id: 1 }] },
    { id: 20, name: 'Блок Б', valves: [] },
];

beforeEach(() => {
    jest.clearAllMocks();
    valvesApi.getAll.mockResolvedValue(valves);
    greenhousesApi.getAll.mockResolvedValue(greenhouses);
    valvesApi.linkGreenhouse.mockResolvedValue({});
    valvesApi.unlinkGreenhouse.mockResolvedValue({});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
});

describe('ValvesPage — изолированное внесение отказов', () => {
    test('FI-01: недоступен API клапанов — страница показывает контролируемую ошибку', async () => {
        injectRejectedCall(valvesApi.getAll, makeNetworkError('Valves API unavailable'));

        render(<ValvesPage />);

        expect(await screen.findByText(/Не удалось загрузить данные/i)).toBeInTheDocument();
        expect(greenhousesApi.getAll).toHaveBeenCalledTimes(1);
    });

    test('FI-02: таймаут API теплиц — страница показывает контролируемую ошибку', async () => {
        injectRejectedCall(greenhousesApi.getAll, makeNetworkError('Greenhouses API timeout', 'ETIMEDOUT'));

        render(<ValvesPage />);

        expect(await screen.findByText(/Не удалось загрузить данные/i)).toBeInTheDocument();
        expect(valvesApi.getAll).toHaveBeenCalledTimes(1);
    });
});

describe('ValvesPage — регрессионный сценарий сохранения выбранного клапана', () => {
    test('REG-01: после привязки теплицы остаётся выбранным тот же клапан', async () => {
        render(<ValvesPage />);

        fireEvent.click(await screen.findByRole('button', { name: 'PGV-202' }));
        expect(screen.getByRole('heading', { name: 'PGV-202' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Добавить теплицу/i }));
        expect(await screen.findByRole('heading', { name: 'Добавить теплицу' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));

        await waitFor(() => expect(valvesApi.linkGreenhouse).toHaveBeenCalledWith(2, { blockId: 20 }));
        await waitFor(() => expect(valvesApi.getAll).toHaveBeenCalledTimes(2));
        expect(await screen.findByRole('heading', { name: 'PGV-202' })).toBeInTheDocument();
    });
});
