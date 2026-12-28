// The port the application asks issue trackers through. Use cases depend on this interface only; the Jira REST
// adapter (or a fake in tests) is chosen at the composition root and passed in.

export interface Issue {
  // The tracker's own key, such as PROJ-123. Never contains '#' or ':'.
  key: string
  // The project the issue belongs to, such as PROJ.
  project: string
  summary: string
  // Plain text, already flattened from the tracker's rich format.
  description: string
  status: string
  priority: string | null
  url: string
  // When the issue was last changed, as the tracker reports it.
  updatedAt: Date
  // The account id of who reported it; null when the tracker does not say. Never a display name.
  reporterId: string | null
  // Who made it and who it is assigned to, as account ids.
  creatorId: string | null
  assigneeId: string | null
  // Whether the tracker counts it as finished.
  done: boolean
  createdAt: Date
}

// One change in the history of an issue: who made it and which fields it touched.
export interface IssueEdit {
  authorId: string
  fields: readonly string[]
}

export interface IssueComment {
  id: string
  // The account id of the author.
  authorId: string
  // The account id of who last changed it.
  updateAuthorId: string
  // Plain text, with the addresses of its links.
  text: string
  createdAt: Date
}

// A comment whose fate is unknown: it may or may not be on the issue, so it must not be sent again.
export class CommentUncertain extends Error {
  constructor() {
    super('the tracker did not say whether the comment was added')
    this.name = 'CommentUncertain'
  }
}

export interface IssueQuery {
  // Issues changed at or after this moment.
  since: Date
  // And before this one, when it is given.
  until?: Date
  maxResults?: number
}

export interface IssueTrackerPort {
  // Open issues assigned to the authenticated user, oldest change first.
  assignedToMe: (query: IssueQuery) => Promise<Issue[]>
  // One issue, or null when it does not exist or cannot be read.
  findIssue: (key: string) => Promise<Issue | null>
  // Every comment of the issue, oldest first.
  commentsOf: (key: string) => Promise<IssueComment[]>
  // Adds one comment; `url`, which is part of `text`, is written as a link. Throws CommentUncertain when it cannot be
  // told whether the comment was added.
  addComment: (key: string, text: string, url: string) => Promise<void>
  // The whole history of the issue, oldest first. Throws when not all of it could be read.
  changelogOf: (key: string) => Promise<IssueEdit[]>
  // The account id of the authenticated user.
  myAccountId: () => Promise<string>
}
