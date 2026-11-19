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
import { PublicLayout } from '@/components/layout'

import { GettingStarted, HomeCta, HomeFooter } from './sections'
import { SiteMonitor } from './site-monitor'

export function NeoHome({ isAuthenticated }: { isAuthenticated: boolean }) {
  return (
    <div className='nb-page min-h-svh'>
      <PublicLayout showMainContainer={false}>
        <main className='mx-auto w-full max-w-[1180px] px-5 pt-[92px] md:px-8'>
          <SiteMonitor />
          <GettingStarted />
          <HomeCta isAuthenticated={isAuthenticated} />
          <HomeFooter />
        </main>
      </PublicLayout>
    </div>
  )
}
