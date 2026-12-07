---
id: buffit.calls.access
title: Занятия и разговор с тренером — BUFF IT
description: Обсудите цель и формат занятий с Игорем Назаровым. CONNECT — отдельный сервис видеозвонков.
route: /calls-access.html
ogImage: /og/calls-access.jpg
ogAlt: "Занятия и разговор с тренером — BUFF IT"
---

<LandingPageHero
  sectionId="calls-hero"
  category="Разговор с тренером"
  description="Запишитесь на вводный созвон прямо в браузере: обсудите цель, опыт и удобное расписание. Для очных занятий в Тюмени действуют отдельные условия."
  actionLabel="Записаться на вводный созвон"
  actionHref="https://fitness.yokhan.xyz/onboarding/personal-survey"
  imageSrc="/landing-media/calls-desktop.avif"
  imageAlt="Онлайн-консультации и тренировки по видеосвязи BUFF IT CONNECT"
>

```yaml titleLines
- Обсудите цель
- и расписание занятий
```

```yaml supportLines
- Онлайн-формат и время созвона согласуются с Игорем
- Отдельный сервис видеозвонков CONNECT на connect.yokhan.xyz
```

</LandingPageHero>

<LandingCardSection
  sectionId="calls-flow"
  title="Сначала согласуйте время, затем подключайтесь к звонку"
  presentation="grid-3"
>

```yaml items
- eyebrow: Сопровождение
  title: Заниматься с тренером
  description: Занятие и время сначала согласуются с Игорем. Открытие CONNECT само по себе не создаёт запись.
  variant: route
  actionLabel: Открыть
  actionHref: /coaching.html
- eyebrow: CONNECT
  title: Открыть видеокомнату
  description: Если время разговора уже согласовано, создайте комнату или войдите по приглашению.
  variant: route
  actionLabel: Открыть
  actionHref: https://connect.yokhan.xyz/
- eyebrow: Самостоятельно
  title: Посмотреть программы
  description: Сравните программы по цели и месту занятий, прежде чем выбирать сопровождение.
  variant: route
  actionLabel: Открыть
  actionHref: /programs.html
```

</LandingCardSection>

<LandingCta
  sectionId="calls-cta"
  eyebrow="Видеосвязь"
  title="Откройте видеокомнату или напишите напрямую"
  description="Если время уже согласовано — входите в CONNECT; если удобнее обсудить детали в чате, напишите Игорю в Telegram."
  actionLabel="Открыть CONNECT"
  actionHref="https://connect.yokhan.xyz/"
  secondaryActionLabel="Написать Игорю в Telegram"
  secondaryActionHref="https://t.me/yokhan_yokhan"
/>

<LandingHomeFooter
  description="Тренировки, вкусное и здоровое питание, консультации — в одной системе с Игорем Назаровым."
  legal="Тренировочная система не заменяет медицинскую помощь."
>

```yaml groups
- id: training
  label: Тренировки
  links:
    - id: programs
      label: Все программы
      actionRef: programs
    - id: coaching
      label: Занятия с тренером
      actionRef: coaching
    - id: safety
      label: Безопасность
      actionRef: safety
- id: app
  label: APP
  links:
    - id: guest-trial
      label: Попробовать без регистрации
      actionRef: guestTrial
    - id: login
      label: Войти
      actionRef: login
- id: services
  label: Сервисы и портфолио
  links:
    - id: calls
      label: Видеозвонки CONNECT
      actionRef: calls
    - id: portfolio
      label: Портфолио
      actionRef: portfolio
    - id: projects
      label: Все проекты BUFF IT
      actionRef: projects
    - id: contact
      label: Связаться с Игорем
      actionRef: contact
```

</LandingHomeFooter>
