import type { Option } from 'fp-ts/Option'

export type User = {
  readonly username: string
  readonly token: string
}

export type Shared = {
  readonly user: Option<User>
}
