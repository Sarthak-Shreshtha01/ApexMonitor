import { UserService } from '@modules/users/user.service';
import { CreateProjectRequest } from './dto/project.dto';

export class ProjectsService {
  private usersService = new UserService();

  async listUserProjects(userId: string) {
    return this.usersService.listProjects(userId);
  }

  async renameUserProject(userId: string, projectId: string, dto: CreateProjectRequest) {
    return this.usersService.renameProject(userId, projectId, dto.name);
  }

  async changeBillingOwner(userId: string, projectId: string, toUserId: string) {
    return this.usersService.changeBillingOwner(userId, projectId, toUserId);
  }

  async createUserProject(userId: string, dto: CreateProjectRequest) {
    return this.usersService.createProject(userId, dto.name);
  }
}
