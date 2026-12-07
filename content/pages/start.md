---
id: buffit.start
title: С чего начать — BUFF IT
description: Выберите, как начать: пробная тренировка, программа или разговор с тренером.
route: /start.html
ogImage: /og/start.jpg
ogAlt: "С чего начать — BUFF IT"
---

<LandingPageHero
  sectionId="start-hero"
  category="Начать BUFF IT"
  description="Попробуйте короткую тренировку, выберите готовую программу для самостоятельных занятий или обсудите регулярные тренировки с Игорем."
  actionLabel="Попробовать 10 минут"
  actionHref="https://fitness.yokhan.xyz/train/guest"
  imageSrc="/landing-media/home-desktop.avif"
  imageAlt="Варианты знакомства с тренировочной системой BUFF IT"
>

```yaml titleLines
- Выберите,
- как начать
```

```yaml supportLines
- Пробная тренировка в APP без регистрации
- Готовые программы или регулярное ведение с Игорем
```

</LandingPageHero>

<LandingCardSection
  sectionId="start-options"
  title="Как вам удобнее начать?"
  presentation="grid-2"
>

```yaml items
- eyebrow: Без регистрации
  title: Попробовать тренировку
  description: Три упражнения для первого знакомства с APP. Нужен устойчивый стул или край стола.
  variant: route
  actionLabel: Открыть пробную тренировку
  actionHref: https://fitness.yokhan.xyz/train/guest
- eyebrow: Самостоятельно · 1 990 ₽/мес
  title: BUFF IT Premium и программы
  description: "Пошаговые программы для дома, зала и улицы, питание и список покупок. 7 дней пробно, затем BUFF IT Premium (1 990 ₽/мес)."
  variant: route
  actionLabel: Оформить BUFF IT Premium
  actionHref: https://fitness.yokhan.xyz/store?offer=fitness-pass-monthly-rub
- eyebrow: С тренером
  title: Обсудить занятия
  description: Два онлайн-занятия в неделю и домашнее задание — 32 000 ₽/мес (4 000 ₽ за тренировку). Три онлайн-занятия — 48 000 ₽/мес. Разовая консультация — 5 000 ₽.
  variant: offer
  actionLabel: Записаться на вводный созвон
  actionHref: https://fitness.yokhan.xyz/onboarding/personal-survey
- eyebrow: Перед началом
  title: План для новичка
  description: Начните с посильного графика, доступной нагрузки и оценки первой недели.
  variant: route
  actionLabel: Как начать после перерыва
  actionHref: https://yokhan.xyz/guide/
```

</LandingCardSection>

<LandingCta
  sectionId="start-cta"
  eyebrow="Вводный созвон"
  title="Обсудим подходящий вариант старта"
  description="Запишитесь на короткий вводный созвон прямо в браузере — подберём формат под график, цель и ограничения. Или напишите Игорю в Telegram."
  actionLabel="Записаться на вводный созвон"
  actionHref="https://fitness.yokhan.xyz/onboarding/personal-survey"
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
