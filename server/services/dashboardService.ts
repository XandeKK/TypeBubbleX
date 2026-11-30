import type { DashboardSummary } from '../../shared/types/project.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';

export class DashboardService {
  public getSummary(): DashboardSummary {
    const stats = projectRepository.getGlobalStats();
    const recentProjects = projectRepository.findRecent(6);
    const projectsInProgress = projectRepository.findInProgress(6);
    const recentChapters = chapterRepository.findRecent(8);
    const completedChapters = chapterRepository.findByStatuses(['completed'], 6);
    const pendingTranslationChapters = chapterRepository.findByStatuses(
      ['not_started', 'translating'],
      6
    );
    const pendingEditingChapters = chapterRepository.findByStatuses(
      ['translation_completed', 'editing'],
      6
    );

    return {
      stats,
      recentProjects,
      projectsInProgress,
      recentChapters,
      completedChapters,
      pendingTranslationChapters,
      pendingEditingChapters,
    };
  }
}

export const dashboardService = new DashboardService();
