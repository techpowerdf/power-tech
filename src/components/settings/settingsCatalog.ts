import React from 'react';
import {
  Store,
  Palette,
  Users,
  Wrench,
  ShoppingCart,
  TrendingDown,
  MessageSquare,
  HardDrive
} from 'lucide-react';
import { UserPermissions } from '../../types';

export type SettingsCategoryId =
  | 'empresa'
  | 'aparencia'
  | 'equipe'
  | 'os'
  | 'vendas_orcamentos'
  | 'financeiro'
  | 'whatsapp'
  | 'sistema';

export interface SettingsCategoryMeta {
  id: SettingsCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  scope: 'global' | 'individual' | 'misto';
  keywords: string[];
}

export const SETTINGS_CATEGORIES: SettingsCategoryMeta[] = [
  {
    id: 'empresa',
    label: 'Empresa e Loja',
    shortLabel: 'Empresa',
    description: 'Razão social, CNPJ, contatos e endereço exibidos em documentos.',
    icon: Store,
    accentClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    scope: 'global',
    keywords: ['empresa', 'loja', 'razao social', 'nome fantasia', 'cnpj', 'receita', 'ie', 'telefone', 'endereco', 'cep']
  },
  {
    id: 'aparencia',
    label: 'Aparência e Interface',
    shortLabel: 'Aparência',
    description: 'Tema, fontes, densidade, barra lateral, cores e estilo visual de listas.',
    icon: Palette,
    accentClass: 'bg-purple-500/15 text-purple-400 border-purple-500/30',
    scope: 'individual',
    keywords: ['tema', 'claro', 'escuro', 'misto', 'fonte', 'tamanho', 'densidade', 'compacta', 'barra lateral', 'sidebar', 'logo', 'cores', 'status', 'simulador', 'badge']
  },
  {
    id: 'equipe',
    label: 'Equipe, Usuários e Vendedores',
    shortLabel: 'Equipe & Acessos',
    description: 'Minha conta, usuários do sistema, permissões por módulo e vendedores.',
    icon: Users,
    accentClass: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
    scope: 'misto',
    keywords: ['usuario', 'login', 'senha', 'perfil', 'permissao', 'acesso', 'operador', 'admin', 'vendedor', 'comissao', 'equipe']
  },
  {
    id: 'os',
    label: 'Ordens de Serviço',
    shortLabel: 'Ordens de Serviço',
    description: 'Técnico padrão, formato inicial de vias, garantia legal e rodapé técnico.',
    icon: Wrench,
    accentClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
    scope: 'global',
    keywords: ['os', 'ordem de servico', 'tecnico', 'garantia', 'termo', 'cdc', 'vias', 'rodape', 'impressao']
  },
  {
    id: 'vendas_orcamentos',
    label: 'Vendas (PDV) e Orçamentos',
    shortLabel: 'PDV & Orçamentos',
    description: 'Impressora padrão (A4/80mm/58mm), vias, chave PIX e padrões de orçamento.',
    icon: ShoppingCart,
    accentClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    scope: 'global',
    keywords: ['pdv', 'venda', 'impressora', 'termica', '80mm', '58mm', 'a4', 'vias', 'pix', 'chave pix', 'orcamento', 'validade', 'condicoes', 'pagamento', 'infinitepay', 'taxa', 'taxas', 'cartao', 'credito', 'debito', 'parcela', 'parcelas', 'mdr', 'maquininha']
  },
  {
    id: 'financeiro',
    label: 'Financeiro e Categorias',
    shortLabel: 'Financeiro',
    description: 'Categorias de despesas integradas ao Financeiro, lançamentos e relatórios.',
    icon: TrendingDown,
    accentClass: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    scope: 'global',
    keywords: ['financeiro', 'gasto', 'despesa', 'categoria', 'contas a pagar', 'icone', 'cor']
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp, Mensagens e Avaliações',
    shortLabel: 'WhatsApp',
    description: 'Modelos de mensagens, envio automático de PDF e link de avaliação Google.',
    icon: MessageSquare,
    accentClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    scope: 'global',
    keywords: ['whatsapp', 'mensagem', 'avaliacao', 'google', 'pos venda', 'pronto para retirada', 'entregue', 'pdf', 'tags']
  },
  {
    id: 'sistema',
    label: 'Sistema, Documentos e Atalhos Técnicos',
    shortLabel: 'Sistema & Docs',
    description: 'Diretório de documentos, status de rede e atalhos para Fiscal e Backup.',
    icon: HardDrive,
    accentClass: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
    scope: 'global',
    keywords: ['sistema', 'pasta', 'diretorio', 'documentos', 'pdf', 'rede', 'ip', 'backup', 'fiscal', 'nota fiscal', 'atalho']
  }
];

export function migrateLegacySettingsTabId(rawTab?: string | null): SettingsCategoryId {
  switch (rawTab) {
    case 'empresa':
    case 'loja':
      return 'empresa';
    case 'aparencia':
    case 'layout':
      return 'aparencia';
    case 'equipe':
    case 'usuarios':
    case 'vendedores':
      return 'equipe';
    case 'os':
      return 'os';
    case 'vendas_orcamentos':
    case 'pdv':
      return 'vendas_orcamentos';
    case 'financeiro':
    case 'gastos':
      return 'financeiro';
    case 'whatsapp':
      return 'whatsapp';
    case 'sistema':
      return 'sistema';
    default:
      return 'empresa';
  }
}

export function filterSettingsCategories(query: string): SettingsCategoryMeta[] {
  const clean = query
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!clean) return SETTINGS_CATEGORIES;

  return SETTINGS_CATEGORIES.filter((cat) => {
    const haystack = [cat.label, cat.shortLabel, cat.description, ...cat.keywords]
      .join(' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return haystack.includes(clean);
  });
}

export interface PermissionModuleDefinition {
  key: keyof UserPermissions;
  label: string;
  desc: string;
  icon: string;
}

export const PERMISSION_MODULES_LIST: PermissionModuleDefinition[] = [
  { key: 'dashboard', label: 'Painel Geral (Dashboard)', desc: 'Visão geral de métricas e gráficos do sistema', icon: '📊' },
  { key: 'reports', label: 'Faturamento & Relatórios Financeiros', desc: 'Acesso a receitas, lucros, CMV e faturamento consolidado', icon: '📈' },
  { key: 'expenses', label: 'Financeiro & Despesas', desc: 'Gestão de gastos, contas a pagar, receber e recorrências', icon: '💳' },
  { key: 'workOrders', label: 'Ordens de Serviço (OS)', desc: 'Criar, visualizar, editar e finalizar OSs', icon: '🛠️' },
  { key: 'workOrdersDelete', label: 'Excluir Ordens de Serviço', desc: 'Permite apagar ordens de serviço com senha admin', icon: '🗑️' },
  { key: 'pos', label: 'Ponto de Venda (PDV)', desc: 'Realizar vendas balcão e emitir recibos', icon: '🛒' },
  { key: 'quotes', label: 'Orçamentos / Propostas', desc: 'Criar, editar e converter orçamentos em OS/venda', icon: '📝' },
  { key: 'inventory', label: 'Estoque & Peças', desc: 'Cadastrar produtos e ajustar estoque físico', icon: '📦' },
  { key: 'services', label: 'Catálogo de Serviços (Mão de Obra)', desc: 'Gerenciar tabela de serviços e mão de obra', icon: '⚙️' },
  { key: 'customers', label: 'Clientes', desc: 'Consultar, cadastrar e editar histórico de clientes', icon: '👥' },
  { key: 'companies', label: 'Empresas & Contratos B2B', desc: 'Gerenciar empresas, planos, contratos e CRM B2B', icon: '🏢' },
  { key: 'fiscal', label: 'Notas Fiscais (NF-e / NFS-e)', desc: 'Emitir e gerenciar documentos fiscais', icon: '📄' },
  { key: 'backup', label: 'Backup & Segurança', desc: 'Fazer backup ou restaurar cópias do sistema', icon: '💾' },
  { key: 'settings', label: 'Configurações Gerais', desc: 'Alterar regras da loja, impressão, aparência e equipe', icon: '🔧' }
];
