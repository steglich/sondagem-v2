import { Routes } from '@angular/router';
import { InicioComponent } from './inicio.component';
import { PareamentoComponent } from './pareamento.component';
import { ExecucoesComponent } from './execucoes.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', component: InicioComponent },
  { path: 'pareamento', component: PareamentoComponent },
  // Usada só no navegador, com `npm run dev`, até a etapa 10.
  { path: 'execucoes', component: ExecucoesComponent },
  { path: '**', redirectTo: '' },
];
