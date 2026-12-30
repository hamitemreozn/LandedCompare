/**
 * Home: where the goods are, what is waiting for someone, and where to start.
 *
 * The five stops are the order goods move in, which is also the order of the
 * navigation, so the first thing a new user learns here holds everywhere.
 */
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LucideIcon } from 'lucide-react'
import { hrefFor, hrefForNew, type RouteId } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import type { SupportedLocale } from '../../i18n'
import { Icons } from '../../ui/icons'
import { listProducts } from '../catalog/productService'
import { listCustomers, listSuppliers } from '../parties/partyService'
import { FailureBanner, LoadingCard } from '../shared/DocumentParts'
import { formatDate, formatExact } from '../shared/exactFormat'
import { unitLabel } from '../shared/units'
import { today, useLoaded } from '../shared/useDocuments'
import { homeTasks, type HomeTask, type TaskKind } from './homeTasks'

/** Each stop's height on the line, in the pixels of `.voyage__line`. */
const STOPS = [
  { route: 'analysis', y: 40 }, { route: 'purchases', y: 18 }, { route: 'inbound', y: 50 }, { route: 'inventory', y: 24 }, { route: 'outbound', y: 38 },
] as const

/** One smooth line through the stops, running off both edges. */
const LINE = [{ x: -80, y: 26 }, ...STOPS.map((stop, index) => ({ x: 100 + index * 200, y: stop.y })), { x: 1080, y: 14 }]
  .reduce((path, point, index, points) => {
    if (index === 0) return `M${point.x} ${point.y}`
    const before = points[index - 1]!
    const middle = (before.x + point.x) / 2
    return `${path} C${middle} ${before.y} ${middle} ${point.y} ${point.x} ${point.y}`
  }, '')

const TASK_ICONS: Readonly<Record<TaskKind, LucideIcon>> = {
  short: Icons.short, receive: Icons.inbound, lateShipment: Icons.late, lateOrder: Icons.late, dispatch: Icons.outbound, dispatchDated: Icons.outbound, reservation: Icons.reservations, order: Icons.draft,
  projectEmpty: Icons.compare, quote: Icons.compare, decide: Icons.compare, deliver: Icons.outbound, finishShipment: Icons.check, finishOrder: Icons.check,
}

const QUICK: readonly { readonly key: string; readonly href: string; readonly icon: LucideIcon }[] = [
  { key: 'compare', href: hrefForNew('analysis'), icon: Icons.compare },
  { key: 'order', href: hrefForNew('purchases'), icon: Icons.purchasing },
  { key: 'inbound', href: hrefForNew('inbound'), icon: Icons.inbound },
  { key: 'outbound', href: hrefForNew('outbound'), icon: Icons.outbound },
  { key: 'stockEntry', href: hrefForNew('inventory'), icon: Icons.inventory },
  { key: 'stock', href: hrefFor('inventory'), icon: Icons.count },
]

const SHOWN = 6

export function DashboardScreen({ locale }: { readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const load = useCallback(async () => {
    const { operations } = gateway
    const [products, suppliers, customers, projects, stock, orders, inbound, outbound, reservations] = await Promise.all([
      listProducts(gateway, organization.id), listSuppliers(gateway, organization.id), listCustomers(gateway, organization.id), gateway.projects.list(organization.id),
      operations.listStock(organization.id), operations.listPurchaseOrders(organization.id), operations.listInboundShipments(organization.id),
      operations.listOutboundShipments(organization.id), operations.listReservations(organization.id),
    ])
    return { products, suppliers, customers, projects, stock, orders, inbound, outbound, reservations }
  }, [gateway, organization.id])
  const { data, failure, reload } = useLoaded(load)
  const tasks = useMemo(() => (data === undefined ? [] : homeTasks(data, today())), [data])

  if (data === undefined) {
    return (
      <div className="page">
        <h1 className="visually-hidden">{t('dashboard.title')}</h1>
        {failure === undefined ? <LoadingCard /> : <FailureBanner failure={failure} onRetry={reload} />}
      </div>
    )
  }
  const moving = data.inbound.filter((row) => (row.status === 'IN_TRANSIT' || row.status === 'IN_CUSTOMS' || row.status === 'ARRIVED'))
  const inCustoms = moving.filter((row) => row.status === 'IN_CUSTOMS').length
  const values: Readonly<Record<(typeof STOPS)[number]['route'], number>> = {
    analysis: data.projects.filter((project) => project.active).length,
    purchases: data.orders.filter((order) => order.status === 'ORDERED').length,
    inbound: moving.length,
    inventory: data.stock.filter((row) => row.physical !== '0').length,
    outbound: data.outbound.filter((row) => row.status === 'DRAFT' || row.status === 'DISPATCHED').length,
  }
  const waitingAt = (route: RouteId) => tasks.some((task) => task.stop === route)
  const setUp = [
    { key: 'product', done: data.products.length > 0, href: hrefForNew('products') }, { key: 'supplier', done: data.suppliers.length > 0, href: hrefForNew('suppliers') },
    { key: 'customer', done: data.customers.length > 0, href: hrefForNew('customers') }, { key: 'stock', done: data.stock.some((row) => row.movementCount > 0), href: hrefForNew('inventory') },
  ]

  return (
    <div className="page">
      {/* The breadcrumb shows the name; the page opens with what matters instead. */}
      <h1 className="visually-hidden">{t('dashboard.title')}</h1>
      <FailureBanner failure={failure} onRetry={reload} />

      <section className="voyage" aria-labelledby="home-voyage">
        <h2 className="voyage__title" id="home-voyage">{tasks.length === 0 ? t('guide.home.clear') : t('guide.home.waiting', { count: tasks.length })}</h2>
        <p className="voyage__lead">{t(tasks.length === 0 ? 'guide.home.lead' : 'guide.home.leadMarked')}</p>
        <div className="voyage__map">
          <svg className="voyage__line" viewBox="0 0 1000 72" preserveAspectRatio="none" aria-hidden="true"><path d={LINE} /></svg>
          <ol className="voyage__route" aria-label={t('guide.home.route')}>
            {STOPS.map(({ route, y }) => (
              <li key={route}>
                <a className="port" href={hrefFor(route)} data-waiting={waitingAt(route)} style={{ '--y': y } as React.CSSProperties}>
                  <span className="port__value">{values[route]}</span>{' '}
                  <span className="port__label">{t(`guide.home.ports.${route}.label`)}</span>{' '}
                  <span className="port__note">{route === 'inbound' && inCustoms > 0 ? t('guide.home.inCustoms', { count: inCustoms }) : t(`guide.home.ports.${route}.note`)}</span>
                  {waitingAt(route) ? <span className="visually-hidden">, {t('guide.home.marked')}</span> : null}
                </a>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {setUp.every((step) => step.done) ? null : (
        <section aria-labelledby="home-starter">
          <h2 className="section-title" id="home-starter">{t('guide.home.starter')}</h2>
          <p className="text-muted">{t('guide.home.starterHint')}</p>
          <ol className="starter">
            {setUp.map((step, index) => (
              <li key={step.key}><a href={step.href} data-done={step.done}>
                <span className="steps__number">{step.done ? <Icons.check size={15} strokeWidth={2.5} aria-hidden="true" /> : index + 1}</span>
                <strong>{t(`guide.home.starterItems.${step.key}.title`)}{step.done ? <span className="visually-hidden"> ({t('guide.home.starterDone')})</span> : null}</strong>
                <span>{t(`guide.home.starterItems.${step.key}.body`)}</span>
              </a></li>
            ))}
          </ol>
        </section>
      )}

      <div className="home">
        <TaskList tasks={tasks} locale={locale} />
        <section aria-labelledby="home-quick">
          <h2 className="section-title" id="home-quick">{t('guide.home.quick')}</h2>
          <ul className="quick">
            {QUICK.map(({ key, href, icon: Icon }) => <li key={key}><a href={href}><Icon size={18} strokeWidth={1.75} aria-hidden="true" />{t(`guide.home.quickItems.${key}`)}</a></li>)}
          </ul>
          <p className="records-line">{t('guide.home.records')}{' '}
            <a href={hrefFor('products')}>{t('guide.home.products', { count: data.products.length })}</a>{' · '}
            <a href={hrefFor('suppliers')}>{t('guide.home.suppliers', { count: data.suppliers.length })}</a>{' · '}
            <a href={hrefFor('customers')}>{t('guide.home.customers', { count: data.customers.length })}</a>
          </p>
        </section>
      </div>
    </div>
  )
}

function TaskList({ tasks, locale }: { readonly tasks: readonly HomeTask[]; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const shown = all ? tasks : tasks.slice(0, SHOWN)
  return (
    <section aria-labelledby="home-tasks">
      <h2 className="section-title" id="home-tasks">{t('guide.home.tasks')}</h2>
      {tasks.length === 0 ? <p className="text-muted">{t('guide.home.tasksClear')}</p> : (
        <ul className="tasks">
          {shown.map((task) => {
            const Icon = TASK_ICONS[task.kind]
            const words = {
              code: task.code, party: task.party, name: task.name, count: task.count, date: formatDate(task.date, locale),
              amount: task.amount === undefined ? undefined : formatExact(task.amount, locale), unit: task.unit === undefined ? undefined : unitLabel(task.unit, t),
            }
            return (
              <li key={task.key}><a className="task" href={task.href} data-urgent={task.urgent}>
                <span className="task__icon"><Icon size={18} strokeWidth={1.75} aria-hidden="true" /></span>
                <span className="task__text">
                  <span className="task__title">{t(`guide.home.task.${task.kind}.title`, words)}</span>
                  <span className="task__meta">{t(`guide.home.task.${task.kind}.meta`, words)}</span>
                </span>
                <span className="task__go">{t(`guide.home.task.${task.kind}.go`)}<Icons.chevronRight size={16} aria-hidden="true" /></span>
              </a></li>
            )
          })}
        </ul>
      )}
      {tasks.length > shown.length ? <button type="button" className="button button--ghost" onClick={() => setAll(true)}>{t('guide.home.more', { count: tasks.length - shown.length })}</button> : null}
    </section>
  )
}
