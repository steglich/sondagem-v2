import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';

export interface Status {
  versao: string;
}

// Concentra as chamadas ao núcleo Rust. Só funciona dentro do aplicativo (Tauri).
@Injectable({ providedIn: 'root' })
export class MonitorService {
  getStatus(): Promise<Status> {
    return invoke<Status>('get_status');
  }
}
