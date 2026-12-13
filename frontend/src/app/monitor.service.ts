import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';

export interface Aviso {
  codigo: string;
  mensagem: string;
}

export interface Status {
  versao: string;
  porta: number;
  escutando: boolean;
  extensaoConectada: boolean;
  avisos: Aviso[];
}

export interface StatusDaExtensao {
  conectada: boolean;
}

// Concentra as chamadas ao núcleo Rust. Só funciona dentro do aplicativo (Tauri).
@Injectable({ providedIn: 'root' })
export class MonitorService {
  getStatus(): Promise<Status> {
    return invoke<Status>('get_status');
  }

  getPairingCode(): Promise<string> {
    return invoke<string>('get_pairing_code');
  }

  regeneratePairingCode(): Promise<string> {
    return invoke<string>('regenerate_pairing_code');
  }

  onExtensionStatus(callback: (s: StatusDaExtensao) => void): Promise<UnlistenFn> {
    return listen<StatusDaExtensao>('monitor://extension-status', (e) => callback(e.payload));
  }
}
