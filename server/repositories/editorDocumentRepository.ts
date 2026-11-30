import type Database from 'better-sqlite3';
import type { EditorDocumentEntity } from '../../shared/types/editor.ts';
import { getDatabase } from '../db/connection.ts';

export class EditorDocumentRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findByPageId(pageId: string, db?: Database.Database): EditorDocumentEntity | null {
    const conn = this.getDb(db);
    const row = conn
      .prepare('SELECT * FROM editor_documents WHERE page_id = ?')
      .get(pageId) as EditorDocumentEntity | undefined;
    return row ?? null;
  }

  public findByChapterId(chapterId: string, db?: Database.Database): EditorDocumentEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM editor_documents WHERE chapter_id = ?')
      .all(chapterId) as EditorDocumentEntity[];
  }

  public create(entity: EditorDocumentEntity, db?: Database.Database): EditorDocumentEntity {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO editor_documents (
          id, project_id, chapter_id, page_id, width, height,
          document_json, version, created_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @page_id, @width, @height,
          @document_json, @version, @created_at, @updated_at
        )
      `
      )
      .run(entity);
    return entity;
  }

  public updateByPageId(
    pageId: string,
    patch: {
      width: number;
      height: number;
      document_json: string;
      version: number;
      updated_at: string;
    },
    db?: Database.Database
  ): EditorDocumentEntity | null {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        UPDATE editor_documents
        SET
          width = @width,
          height = @height,
          document_json = @document_json,
          version = @version,
          updated_at = @updated_at
        WHERE page_id = @page_id
      `
      )
      .run({
        page_id: pageId,
        width: patch.width,
        height: patch.height,
        document_json: patch.document_json,
        version: patch.version,
        updated_at: patch.updated_at,
      });
    return this.findByPageId(pageId, conn);
  }
}

export const editorDocumentRepository = new EditorDocumentRepository();
