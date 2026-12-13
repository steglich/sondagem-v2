import { Routes } from '@angular/router';
import { InicioComponent } from './inicio.component';
import { ExecucoesComponent } from './execucoes.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', component: InicioComponent },
  // Usada só no navegador, com `npm run dev`, até a etapa 10.
  { path: 'execucoes', component: ExecucoesComponent },
  { path: '**', redirectTo: '' },
];
