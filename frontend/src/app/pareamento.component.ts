import { Component, NgZone, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Aviso, MonitorService } from './monitor.service';

// Tela de pareamento: mostra o código a digitar nas opções da extensão e o estado da conexão.
@Component({
  selector: 'app-pareamento',
  standalone: true,
  imports: [RouterLink],
  template: `
    <main class="page">
      <p><a routerLink="/">← Início</a></p>
      <h1>Pareamento</h1>

      @if (erro()) {
        <p class="erro" data-testid="erro">{{ erro() }}</p>
      }
      @for (aviso of avisos(); track aviso.codigo) {
        <p class="aviso" data-testid="aviso">{{ aviso.mensagem }}</p>
      }

      <section>
        <h2>Código</h2>
        <p>Digite este código nas opções da extensão do Sondagem.</p>
        <p class="codigo" data-testid="codigo">{{ codigo() }}</p>

        @if (confirmando()) {
          <p data-testid="confirmacao">
            Gerar um código novo desconecta a extensão e encerra as sessões em andamento. Continuar?
          </p>
          <button type="button" data-testid="confirmar" (click)="regenerar()">Sim, gerar novo código</button>
          <button type="button" data-testid="cancelar" (click)="confirmando.set(false)">Cancelar</button>
        } @else {
          <button type="button" data-testid="regenerar" (click)="confirmando.set(true)">Gerar novo código</button>
        }
      </section>

      <section>
        <h2>Extensão</h2>
        <p data-testid="conexao">{{ conectada() ? 'Conectada' : 'Não conectada' }}</p>
        <p>Porta: <span data-testid="porta">{{ porta() }}</span></p>
      </section>
    </main>
  `,
  styles: [
    `.codigo { font: 700 2rem monospace; letter-spacing: 0.15em; user-select: all; }
     .erro { color: #b00020; } .aviso { background: #fff4e5; padding: 0.5rem; border-radius: 4px; }`,
  ],
})
export class PareamentoComponent implements OnInit, OnDestroy {
  private monitor = inject(MonitorService);
  private zone = inject(NgZone);
  private parar?: () => void;
  private destruido = false;

  codigo = signal('…');
  conectada = signal(false);
  porta = signal<number | null>(null);
  avisos = signal<Aviso[]>([]);
  erro = signal<string | null>(null);
  confirmando = signal(false);

  async ngOnInit() {
    try {
      // Estado inicial primeiro: uma conexão anterior à abertura da tela também aparece.
      const [status, codigo] = await Promise.all([this.monitor.getStatus(), this.monitor.getPairingCode()]);
      this.conectada.set(status.extensaoConectada);
      this.porta.set(status.porta);
      this.avisos.set(status.avisos);
      this.codigo.set(codigo);
      const parar = await this.monitor.onExtensionStatus((s) => this.zone.run(() => this.conectada.set(s.conectada)));
      if (this.destruido) parar();
      else this.parar = parar;
    } catch {
      this.erro.set('Esta tela só funciona dentro do aplicativo Sondagem.');
    }
  }

  async regenerar() {
    this.confirmando.set(false);
    try {
      this.codigo.set(await this.monitor.regeneratePairingCode());
      this.erro.set(null);
    } catch (e) {
      this.erro.set(String(e));
    }
  }

  ngOnDestroy() {
    this.destruido = true;
    this.parar?.();
  }
}
