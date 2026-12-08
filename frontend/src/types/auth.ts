export interface User {
  id: string
  username: string
  email: string
  full_name: string
  is_active: boolean
  role: string
  permissions: string[]
}

export interface TokenResponse {
  access_token: string
  token_type: string
}

export interface LoginPayload {
  identifier: string
  password: string
}

export interface RegisterPayload {
  username: string
  email: string
  password: string
  full_name: string
}
