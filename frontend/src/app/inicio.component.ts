import { Component, inject, signal } from '@angular/core';
import { MonitorService } from './monitor.service';

// Tela inicial do aplicativo. Ganha conteúdo nas próximas tarefas (pareamento, sessões).
@Component({
  selector: 'app-inicio',
  standalone: true,
  template: `<main class="page">
    <h1>Sondagem</h1>
    <p data-testid="versao">{{ versao() }}</p>
  </main>`,
})
export class InicioComponent {
  private monitor = inject(MonitorService);
  versao = signal('carregando…');

  constructor() {
    this.monitor.getStatus().then(
      (s) => this.versao.set(`Versão ${s.versao}`),
      () => this.versao.set('Fora do aplicativo: sem acesso ao núcleo.'),
    );
  }
}
