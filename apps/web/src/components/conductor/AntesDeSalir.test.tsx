import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { loadAutoplayPreference, saveAutoplayPreference } from '../../services/coaching-voice.js';
import { AntesDeSalir } from './AntesDeSalir.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  window.localStorage.clear();
});

describe('AntesDeSalir (frente9-conductor salida 7)', () => {
  it('dice el estado real de la ubicación', () => {
    const { rerender } = render(<AntesDeSalir ubicacion="granted" />);
    expect(screen.getByTestId('antes-ubicacion')).toHaveTextContent('Lista');
    rerender(<AntesDeSalir ubicacion="prompt" />);
    expect(screen.getByTestId('antes-ubicacion')).toHaveTextContent(
      'El teléfono te la pide al confirmar el retiro.',
    );
    rerender(<AntesDeSalir ubicacion="denied" />);
    expect(screen.getByTestId('antes-ubicacion')).toHaveTextContent('Bloqueada');
  });

  it('«Encender avisos por audio» guarda la preferencia y lo dice', () => {
    render(<AntesDeSalir ubicacion="granted" />);
    expect(loadAutoplayPreference()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Encender avisos por audio' }));
    expect(loadAutoplayPreference()).toBe(true);
    expect(screen.getByTestId('antes-audio')).toHaveTextContent('Encendidos');
    expect(screen.queryByRole('button', { name: 'Encender avisos por audio' })).toBeNull();
  });

  it('con los avisos ya encendidos no ofrece encenderlos', () => {
    saveAutoplayPreference(true);
    render(<AntesDeSalir ubicacion="granted" />);
    expect(screen.getByTestId('antes-audio')).toHaveTextContent('Encendidos');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('la tarjeta de la voz no nombra la activación sin manos y enlaza a «Letra, color y voz»', async () => {
    const { container } = render(<AntesDeSalir ubicacion="granted" />);
    expect(screen.getByTestId('voz-con-un-toque')).toHaveTextContent(
      'La voz, por ahora, con un toque.',
    );
    expect(screen.getByTestId('voz-con-un-toque')).toHaveTextContent(
      'En cada viaje vas a ver un micrófono.',
    );
    expect(container).not.toHaveTextContent(/oye,? booster/i);
    expect(screen.getByRole('link', { name: 'Letra, color y voz' })).toHaveAttribute(
      'href',
      '/app/conductor/configuracion',
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});
