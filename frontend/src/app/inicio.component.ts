import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MonitorService } from './monitor.service';

// Tela inicial do aplicativo. Ganha conteúdo nas próximas tarefas (sessões, relatório).
@Component({
  selector: 'app-inicio',
  standalone: true,
  imports: [RouterLink],
  template: `<main class="page">
    <h1>Sondagem</h1>
    <p data-testid="versao">{{ versao() }}</p>
    <nav><a routerLink="/pareamento" data-testid="ir-pareamento">Pareamento</a></nav>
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
