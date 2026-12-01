import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** Sessão compartilhada entre instâncias; nenhum token é armazenado. */
@Entity('auth_sessoes')
@Index('idx_auth_sessoes_expira_em', ['expiraEm'])
export class SessaoEntity {
  @PrimaryColumn('uuid') id: string;
  @Column({ type: 'varchar', length: 255 }) email: string;
  @Column({ name: 'criado_em', type: 'timestamptz' }) criadoEm: Date;
  @Column({ name: 'expira_em', type: 'timestamptz' }) expiraEm: Date;
  @Column({ name: 'revogado_em', type: 'timestamptz', nullable: true })
  revogadoEm: Date | null;
}
