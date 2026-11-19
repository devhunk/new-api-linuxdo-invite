/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
// ============================================================================
// Home Page Types
// ============================================================================

/**
 * Response from home page content API
 */
export interface HomePageContentResponse {
  success: boolean
  message?: string
  data?: string
}

/**
 * Home page content result from hook
 */
export interface HomePageContentResult {
  content: string
  isLoaded: boolean
  isUrl: boolean
}

export interface SiteStats {
  launched_at: number
  total_tokens: number
  total_requests: number
  today_tokens: number
  today_requests: number
  active_users_today: number
  total_users: number
  enabled_models: number
  server_time: number
  updated_at: number
}

export interface SiteStatsResponse {
  success: boolean
  message?: string
  data?: SiteStats
}

export interface SiteTrendPoint {
  date: string
  tokens: number
  requests: number
  active_users: number
}

export interface SiteTrend {
  days: SiteTrendPoint[]
  updated_at: number
  server_time: number
}

export interface SiteTrendResponse {
  success: boolean
  message?: string
  data?: SiteTrend
}
