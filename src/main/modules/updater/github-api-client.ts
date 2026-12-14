const OWNER = "dbnz1978-netizen";
const REPOSITORY = "legion-browser";
const API_BASE = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 15_000;

interface GitHubUser {
  login?: string;
}

interface GitHubRepository {
  full_name?: string;
}

export class GitHubApiClient {
  async validatePat(pat: string): Promise<void> {
    const user = await this.request<GitHubUser>("/user", pat);
    if (user.login?.toLowerCase() !== OWNER) {
      throw new Error("Этот GitHub PAT принадлежит другому аккаунту. Нужен токен владельца dbnz1978-netizen.");
    }

    const repository = await this.request<GitHubRepository>(
      `/repos/${OWNER}/${REPOSITORY}`,
      pat
    );
    if (repository.full_name?.toLowerCase() !== `${OWNER}/${REPOSITORY}`) {
      throw new Error("У GitHub PAT нет доступа к репозиторию LEGION.");
    }

    const releases = await this.request<unknown>(
      `/repos/${OWNER}/${REPOSITORY}/releases?per_page=1`,
      pat
    );
    if (!Array.isArray(releases)) {
      throw new Error("GitHub вернул неожиданный ответ при проверке доступа к релизам.");
    }
  }

  private async request<T>(path: string, pat: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(API_BASE + path, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${pat}`,
          "X-GitHub-Api-Version": "2022-11-28"
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch {
      throw new Error("Не удалось связаться с GitHub. Проверьте подключение к интернету и повторите попытку.");
    }

    if (response.status === 401) {
      throw new Error("GitHub отклонил PAT. Проверьте токен или создайте новый.");
    }
    if (response.status === 403) {
      throw new Error("GitHub PAT не имеет необходимых разрешений Contents: Read-only и Metadata: Read-only.");
    }
    if (response.status === 404) {
      throw new Error("Репозиторий LEGION не найден или PAT не имеет к нему доступа.");
    }
    if (!response.ok) {
      throw new Error(`GitHub вернул ошибку проверки PAT (HTTP ${response.status}). Повторите попытку позже.`);
    }

    return (await response.json()) as T;
  }
}
