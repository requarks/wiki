<template>
  <!--
    `h-full min-h-0`: the shell hands this page a definite height, and the page has to CLAIM it for
    the article column below to scroll on its own. Left to grow, the whole page would scroll inside
    the shell instead and take the sidebars with it.
  -->
  <w-page class="flex flex-col h-full min-h-0">
    <!--
      Both bars are about a page: where it sits and when it was last written to. A path with no page
      has neither to report -- the trail would end on a crumb that leads nowhere and the bar would read
      "Last modified on N/A" -- so the missing-page screen below is the whole column.
    -->
    <!-- -> `py-1` on a phone: with the date gone the bar holds one line of small type, and 8px above and
            below it made a strip nearly as tall as the crumbs themselves -->
    <!-- -> Chrome, so in the interface's language and direction, as the header below it is -->
    <!-- -> Put away entirely as the article is scrolled, and brought back for keyboard focus arriving
            in it -- see `composables/collapsingChrome.js` -->
    <div
      ref="breadcrumbBar"
      class="page-breadcrumbs py-1 px-4 sm:py-2 flex flex-wrap"
      :class="{ 'chrome-collapsible': isChromeActive, 'is-collapsed': isChromeCollapsed }"
      @focusin="expandChrome"
      :lang="commonStore.locale"
      :dir="siteStore.localeDir(commonStore.locale)"
      v-if="!editorStore.isActive && !pageStore.notFound">
      <div class="min-w-0 flex-1">
        <w-breadcrumbs
          :items="breadcrumbs"
          :active-color="dark.isActive ? `grey-5` : `grey-7`"
          separator-color="grey">
          <template #separator><w-icon :name="crumbSeparator" /></template>
        </w-breadcrumbs>
      </div>
      <div class="flex-none flex items-center justify-end gap-3">
        <!--
          Beside the date because both say what state the page is in, where the header's row is what
          can be done with it. Whoever is looking at an unpublished page can already see it, so the
          badge is not gated on being logged in the way those actions are: it is telling a reader what
          they are reading, not offering them something to do.

          Kept on a phone, unlike the date: it is one short word, and it changes how everything under it
          should be read.
        -->
        <w-badge
          v-if="pageStore.publishState === `draft`"
          class="uppercase"
          color="negative"
          :label="t(`editor.props.draft`)" />
        <!--
          Off on a phone: on a 390px screen the date takes a whole line of its own under the trail, which
          is a lot of room for something a reader is not here for -- and the trail itself is how they get
          back out, so that is what the bar keeps.
        -->
        <!--
          A base names who as well as when: it has no sidebar to say "Last edited by" in, and its last
          edit is as likely to be somebody else's change to a record, arriving while it is open.
        -->
        <div class="text-caption text-grey-6 hidden sm:block">
          <i18n-t
            :keypath="lastEditorName ? `common.page.lastModifiedBy` : `common.page.lastModified`">
            <template #date>
              <strong>{{ lastModified }}</strong>
            </template>
            <template v-if="lastEditorName" #name>
              <strong>{{ lastEditorName }}</strong>
            </template>
          </i18n-t>
        </div>
      </div>
    </div>
    <!-- -> Shrunk rather than put away like the bars above it: it is what says which page this is.
            How far is the tier's, in `_page-chrome.scss`. Same state, same file. A base draws its own,
            see `showBaseLayout` -->
    <page-header
      v-if="!pageStore.notFound && !showBaseLayout"
      :class="{
        'is-aligned': headerBounds !== null,
        'is-collapsible': isChromeActive,
        'is-compact': isChromeActive && isChromeCollapsed
      }"
      :data-chrome-tier="chromeTier"
      @focusin="expandChrome"
      :style="
        headerBounds !== null
          ? {
              '--page-header-inset': `${headerBounds.inset}px`,
              '--page-header-measure': `${headerBounds.width}px`
            }
          : null
      " />
    <!-- -> `min-h-0` so the columns inside can be shorter than their content and scroll -->
    <div
      class="page-container flex min-h-0 flex-nowrap items-stretch"
      :class="{ 'page-container--edge-left': articleEdgeIsLeft }"
      style="flex: 1 1 100%">
      <!--
        `flex flex-col min-h-0`: the strip below is fixed to the top of this column and the scrolling
        article takes what is left, which is what keeps a tab bar at the top of the view rather than
        at the top of the content -- a strip that scrolled away would take with it the only way back
        from the discussion to the page.
      -->
      <div
        class="min-w-0 flex-1 flex flex-col min-h-0"
        :style="tocSide === `left` ? `order: 2;` : `order: 1;`">
        <!--
          Article / Talk / Links, above the content and only where there is somewhere else to go: the
          talk page needs the built-in comments provider on a page that takes comments, for a reader
          the page rules let read them, and the links list needs a page that exists. Every other
          comments provider draws itself UNDER the article instead -- see `PageCommentsEmbed.vue` --
          so on those sites the strip is Article and Links.

          `activeView` and not `state.view`: what the strip highlights has to be what is drawn below
          it, and a `#links` fragment followed to a page with no such tab is drawn as the article.

          Outside the scrolling box rather than at the top of it, which is also what makes an anchor
          land where it should: the scrollport starts under the strip, so a heading jumped to is not
          jumped to underneath it.
        -->
        <page-view-tabs
          v-if="showTalkTab || showLinksTab"
          :model-value="activeView"
          :talk="showTalkTab"
          :links="showLinksTab"
          :idea="isIdea"
          @update:model-value="switchView" />
        <component :is="editorComponents[editorStore.editor]" v-if="editorStore.isActive" />
        <!--
          The lock screen, in place of the article. There is nothing to hide here: the server sent no
          body at all, so this is the whole of what arrived for a protected page.
        -->
        <div v-else-if="pageStore.isLocked" class="page-placeholder">
          <w-icon class="page-placeholder-icon" name="la:lock" />
          <div class="text-h6">{{ t('common.page.locked') }}</div>
          <div class="text-body2 mt-1 opacity-60">{{ t('common.page.lockedHint') }}</div>
          <w-btn
            class="mt-6"
            unelevated
            icon="la:lock-open"
            color="primary"
            padding="xs lg"
            :label="t(`common.page.unlock`)"
            @click="promptUnlock" />
        </div>
        <!--
          The same column for a path with no page behind it, which is a state of this view rather than
          an error screen: the reader is still inside the wiki, at a URL that could hold a page, and
          for anyone who may write one the answer to "this page does not exist" is the button that
          creates it -- at this path, so that the link they followed leads somewhere afterwards.
        -->
        <div v-else-if="pageStore.notFound" class="page-placeholder page-placeholder--scroll">
          <w-icon class="page-placeholder-icon" name="la:file-alt" />
          <!-- -> "...yet" is an invitation, so it is for whoever can take it up; to a reader who
               cannot write here the page simply does not exist -->
          <div class="text-h6">
            {{ canCreatePage ? t('common.newpage.title') : t('common.notfound.subtitle') }}
          </div>
          <div class="text-body2 mt-1 opacity-60" v-if="canCreatePage">
            {{ t('common.newpage.subtitle') }}
          </div>
          <!--
            The path itself, because the sentence above is about a page the reader cannot see and this
            is the one thing that says WHICH page: the link they followed, and what the button is about
            to create.
          -->
          <div class="text-caption font-robotomono mt-3 opacity-50">/{{ pageStore.path }}</div>
          <w-btn
            class="mt-6"
            v-if="canCreatePage"
            unelevated
            icon="la:plus"
            color="primary"
            padding="xs lg"
            :label="t(`common.newpage.create`)"
            @click="createPage" />
          <!-- -> Nothing to create for this reader, so the way out is the way they came -->
          <w-btn
            class="mt-6"
            v-else
            outline
            icon="la:arrow-left"
            color="primary"
            padding="xs lg"
            :label="t(`common.newpage.goback`)"
            @click="goBack" />
          <!-- -> What is under this path, when the site lists it and there is anything to list -->
          <page-folder-children v-if="siteStore.features.listFolderChildren" />
        </div>
        <!--
          A redirection, which is a page with nowhere to read: it takes the reader on rather than
          showing them anything. Ahead of the article because there is no article -- see
          `PageRedirect.vue` -- and behind the two screens above because a page that is locked, or
          that is not there at all, has no target to have been given yet.
        -->
        <page-redirect v-else-if="pageStore.editor === `redirect`" />
        <!--
          A base, which is edited where it is read: its tables in place of the article column, at the
          full width of it and scrolling itself, since a grid of thousands of rows is no article. With
          no Talk or Links tab above it, there is no other view for the column to be on, and it brings
          its own header in place of the page header and the rail (`showBaseLayout`). See
          `PageBase.vue`.
        -->
        <page-base v-else-if="isBase" class="flex-1 min-h-0" />
        <!-- -> No height of its own any more: it is the flexible half of the column above, so what
                is left under the strip is exactly what it gets -->
        <w-scroll-area
          class="page-container-scrl page-article-col flex-1 min-h-0"
          :class="{
            'is-talk': activeView === `talk`,
            'is-feedback-board': isFeedbackBoard,
            'is-idea': isIdea && activeView === `article`,
            'is-annotating': isAnnotating,
            'is-picking': isAnnotating && annotator?.isPicking
          }"
          ref="pageScroller"
          v-else>
          <!-- -> Half the padding on a phone, where 16px a side is 8% of the window spent on margin;
                  the stylesheet has `--content-bleed` to match -->
          <div class="page-container-body p-2 sm:p-4" :class="{ 'is-centered': isCentered }">
            <!--
              Above the article rather than above the toolbars: what an administrator raises a banner
              about is the content, and this is where a reader is already looking.

              The article and nothing else. The band is drawn flush to the top of the column, squared
              off to its edges and closed by a rule -- it is the lid of the page, and a discussion or
              a list of what links here is not the page. `v-if` rather than `v-show`, so it takes its
              own margins with it: hidden, it would still be holding the 1.5rem it puts between
              itself and what follows.
            -->
            <site-banner v-if="activeView === `article`" />
            <!--
              Everything below the banner, held to a measure when the theme asks for the content centered
              (`contentWidth`, see `_page-chrome.scss`). One box rather than a width on each piece: the
              blog byline is inline and cannot be centered as a box of its own. The banner stays outside,
              since it is the lid of the column and is drawn to its edges whatever the theme says.
            -->
            <div class="page-measure">
              <!-- -> What a lifecycle rule put over the article, until somebody marks it reviewed -->
              <page-lifecycle-banner v-if="pageStore.lifecycleBanner && activeView === `article`" />
              <!-- -> What the page's tags say about it, ahead of anything else in the column -->
              <div
                v-if="pageStore.banners.length > 0 && activeView === `article`"
                class="mb-4 flex flex-col gap-2"
                @click="onContentClick">
                <page-banner
                  v-for="banner of pageStore.banners"
                  :key="banner.id"
                  :banner="banner" />
              </div>
              <!--
                That this page is a post, and of what. A wiki page and a blog post look identical
                otherwise -- the breadcrumbs above name the folder rather than the blog, and nothing
                else on the page says a listing somewhere is drawing it.

                Above the article rather than below it, because it is context for what follows; a link
                rather than a label, since the blog is where the rest of the posts are.
              -->
              <router-link
                class="page-blog-byline"
                v-if="pageStore.blog && activeView === `article`"
                :to="blogHref">
                <w-icon name="la:newspaper" size="sm" />
                <span class="pl-2">{{
                  t('common.blog.postedIn', { blog: pageStore.blog.title })
                }}</span>
              </router-link>
              <!--
                `v-show` rather than `v-if` on the article below, so that leaving the discussion and
                coming back does not re-run the page's own scripts or lose where the reader was in it.
              -->
              <page-talk
                v-if="activeView === `talk`"
                ref="talkView"
                :content-root="pageContents"
                @locate-annotation="locateAnnotation" />
              <!--
                Picking passages of the article to post as a comment, started from the Talk view's column.
                Over the article and only while it is the view on screen: the panel and the card it draws
                are teleported to the body, so where this sits in the tree is only what owns it.
              -->
              <page-annotator
                v-if="isAnnotating"
                ref="annotator"
                :root="pageContents"
                :content-revision="state.contentRevision"
                @close="stopAnnotating"
                @posted="onAnnotationsPosted" />
              <!--
                Every annotation on the page at once, from the Talk view's column. Mounted for as long as
                it is switched on, whichever view is showing -- it is turned off from the Talk view, not by
                leaving the article -- and drawing only over the article.
              -->
              <page-annotations-layer
                v-if="state.showAnnotations"
                :root="pageContents"
                :active="activeView === `article`"
                :interactive="!isAnnotating"
                :reveal-id="state.revealAnnotationId"
                :content-revision="state.contentRevision"
                @revealed="state.revealAnnotationId = null"
                @view-comment="viewComment" />
              <!--
                The card over a glossary term in the article, and only where this reader sees glossary
                links at all. The links themselves are made by `applyGlossaryLinks` below.
              -->
              <page-glossary-card
                v-if="glossaryReadable"
                ref="glossaryCard"
                :root="pageContents"
                :locale="pageStore.locale"
                :resolve-term-id="resolveGlossaryTermId"
                @open="openGlossaryLink" />
              <page-links v-if="activeView === `links`" />
              <!--
                A blog's front page, which has no article to draw: its posts are what stands in place of
                one. Inside the scrolling column and not instead of it, unlike a redirection -- a blog is
                somewhere a reader stays, scrolls, and reaches the footer at the bottom of.

                No `activeView` test, unlike the article below: a blog shows neither tab (see
                `showTalkTab`), so there is no other view for this column to be on.
              -->
              <page-blog v-if="isBlog" />
              <!--
                A feedback board's front page, likewise: its ideas in place of an article, for the
                blog's reasons -- see `PageFeedback.vue`.

                In a frame of this page's rather than the component's own box: the board is loaded on
                demand, and the header lines itself up with this measure (`measureHeaderBounds`) --
                which has to be there from the first frame, or the header is drawn at the window's
                edge until the board arrives and then jumps.
              -->
              <div v-if="isFeedbackBoard" class="page-feedback-frame">
                <page-feedback />
              </div>
              <!--
                The head of an idea on a feedback board, over its article: the vote, where it stands
                and what can be done about it. See `PageFeedbackIdea.vue`.
              -->
              <page-feedback-idea
                v-if="isIdea && activeView === `article`"
                @changed="onIdeaChanged" />
              <!--
                Delegated rather than bound per link: the anchors are written by `v-html`, so there is
                nothing here to put a handler on, and they are replaced wholesale on every render.
              -->
              <!-- -> Written in the page's own language and direction, which need not be the interface's -->
              <div
                class="page-contents"
                :class="{
                  'is-asciidoc': pageStore.editor === `asciidoc`,
                  'has-red-links': siteStore.colorizeBrokenLinks
                }"
                :lang="pageStore.locale"
                :dir="siteStore.localeDir(pageStore.locale)"
                ref="pageContents"
                v-show="activeView === `article` && !isBlog && !isFeedbackBoard"
                v-html="pageStore.render"
                @click="onContentClick" />
              <!--
                A box of its own rather than a bare `<template>`, so that `css/_print.scss` has something
                to hide: these are links onward -- the next page, the previous one, a related topic --
                which is the one thing a sheet of paper cannot do anything with. The separator goes with
                them, since it exists only to divide them from the article above.
              -->
              <div
                class="page-relations"
                v-if="
                  pageStore.relations && pageStore.relations.length > 0 && activeView === `article`
                ">
                <w-separator class="my-6" />
                <div class="flex flex-wrap">
                  <!--
                    A side column stays as an empty spacer while there is a center relation, so that
                    the center one keeps the middle third rather than sharing the row with one side.
                  -->
                  <div
                    class="min-w-0 flex-1 text-left"
                    v-if="relationsLeft.length > 0 || relationsCenter.length > 0">
                    <w-btn
                      class="mr-2 mb-2"
                      padding="sm md"
                      outline
                      no-caps
                      color="primary"
                      v-for="rel of relationsLeft"
                      :key="`rel-id-` + rel.id"
                      v-bind="relationLink(rel)">
                      <w-icon :name="rel.icon" />
                      <div class="flex flex-col text-left pl-4">
                        <div class="text-body2">
                          <strong>{{ rel.label }}</strong>
                        </div>
                        <div class="text-caption">{{ rel.caption }}</div>
                      </div>
                    </w-btn>
                  </div>
                  <div class="min-w-0 flex-1 text-center" v-if="relationsCenter.length > 0">
                    <div class="flex flex-col">
                      <w-btn
                        color="primary"
                        flat
                        no-caps
                        v-for="rel of relationsCenter"
                        :key="`rel-id-` + rel.id"
                        v-bind="relationLink(rel)">
                        <w-icon class="mr-2" :name="rel.icon" />
                        <span>{{ rel.label }}</span>
                      </w-btn>
                    </div>
                  </div>
                  <div
                    class="min-w-0 flex-1 text-right"
                    v-if="relationsRight.length > 0 || relationsCenter.length > 0">
                    <w-btn
                      class="ml-2 mb-2"
                      padding="sm md"
                      outline
                      no-caps
                      color="primary"
                      v-for="rel of relationsRight"
                      :key="`rel-id-` + rel.id"
                      v-bind="relationLink(rel)">
                      <div class="flex flex-col text-left pr-4">
                        <div class="text-body2">
                          <strong>{{ rel.label }}</strong>
                        </div>
                        <div class="text-caption">{{ rel.caption }}</div>
                      </div>
                      <w-icon :name="rel.icon" />
                    </w-btn>
                  </div>
                </div>
              </div>
              <!--
                Every provider that is not this wiki's own: at the bottom of the article, which is where
                a site that uses one of them puts its comments and where a reader who uses that provider
                elsewhere expects to find them.
              -->
              <!--
                An idea's discussion, under it rather than on a Talk tab: on a feedback board the
                comments are the conversation about the idea, read as the rest of it. See
                `showInlineTalk`.
              -->
              <page-talk
                v-if="showInlineTalk"
                ref="inlineTalk"
                inline
                :content-root="pageContents" />
              <page-comments-embed v-if="showCommentsEmbed" />
            </div>
          </div>
          <!--
            Inside the scrolling column, and last: this is the bottom of the PAGE, so it is reached by
            reading to the end of it rather than sitting over the article the whole way down.

            The editor replaces this column wholesale, which is how it goes without a footer, and the
            lock screen likewise -- a page that sent no body has no end to arrive at.
          -->
          <w-footer>
            <footer-nav />
          </w-footer>
        </w-scroll-area>
      </div>
      <!--
        The scrim behind the contents panel while it is overlaying the article, which is also how it is
        dismissed without picking a heading. Same treatment as the nav drawer's: see `WDrawer`.
      -->
      <transition name="page-sidebar-scrim">
        <div v-if="tocPanelIsOpen" class="page-sidebar-scrim" @click="closeTocPanel" />
      </transition>
      <!--
        The contents column. Below 750px it stops being a column and becomes a panel that slides in from
        the right over the article -- see the stylesheet -- so it stays mounted at every width and it is
        `is-open` that decides whether it is on screen.

        The click handler closes it on the way out: any anchor inside it is something that takes the reader
        somewhere (a heading, a tag), and a panel left over the place they were going would have to be
        dismissed by hand. A `<button>` in here -- the tag editor's, the rating -- is not that, which is
        why the test is `closest('a')` rather than any click at all.

        In the page's own language and direction, labels included: on a page the interface speaks the
        page's locale (see `App.vue`), so the headings, the tags and the captions beside them are all
        written in it. Which side of the article the column sits on, and where the panel slides in from,
        is the layout's business and is set in physical terms, so neither moves with `dir` -- only with
        the theme's own swap for a right-to-left locale (`invertPositionsForRtl`), which `tocSide` answers.

        While it is a column the reader can fold it away from the actions rail (`is-collapsed`), and it
        slides out towards the edge of the page it sits nearer to -- which `is-left` says.
      -->
      <div
        class="page-sidebar"
        v-if="showSidebar"
        :lang="pageStore.locale"
        :dir="siteStore.localeDir(pageStore.locale)"
        :class="{
          'is-open': tocPanelIsOpen,
          'is-collapsed': sidebarIsCollapsed,
          'is-left': tocSide === `left`
        }"
        :style="tocSide === `left` ? `order: 1;` : `order: 2;`"
        @click="onSidebarClick">
        <!--
          A blog's front page gets its own column. It has none of what the three sections below offer
          -- no headings to list, no body to rate, and its own tags are the front page's rather than
          the blog's -- and what it does have is what the blog is about and when it was written.
          Inside the same element, so the slide-in panel this column becomes below 750px is inherited
          rather than built a second time.
        -->
        <page-blog-sidebar v-if="isBlog" />
        <!-- -> A board's, likewise: where its ideas stand and what they are about -->
        <page-feedback-sidebar v-else-if="isFeedbackBoard" />
        <!--
          The Talk view's column: what can be started from it, in place of the contents, tags, rating
          and last editor, which are all about the article and are not what is on screen.
        -->
        <div v-else-if="activeView === `talk`" class="page-talk-actions">
          <!-- -> Headed the way the article's column is ("Contents"), so the two read as one column
                  that changed what it holds -->
          <div class="page-talk-actions-title">
            <w-icon class="me-2" name="la:comments" color="grey" />
            <div class="text-caption text-grey-7">{{ t('common.comments.commentsTitle') }}</div>
          </div>
          <w-btn
            class="acrylic-btn"
            flat
            no-caps
            color="primary"
            icon="la:comment-medical"
            :label="t('common.comments.newComment')"
            :disable="!talkView?.canStartComment"
            @click="startNewComment" />
          <w-separator class="page-talk-actions-sep" />
          <div class="page-talk-actions-title">
            <w-icon class="me-2" name="la:sticky-note" color="grey" />
            <div class="text-caption text-grey-7">{{ t('common.comments.annotationsTitle') }}</div>
          </div>
          <w-btn
            class="acrylic-btn"
            flat
            no-caps
            color="primary"
            icon="la:highlighter"
            :label="t('common.comments.newAnnotation')"
            :disable="!talkView?.canStartAnnotation"
            @click="startAnnotating" />
          <!-- -> Only something to show where there is a passage still in the page to show; turning it
                  off is always on offer while it is on -->
          <w-btn
            class="acrylic-btn"
            flat
            no-caps
            :color="dark.isActive ? `indigo-4` : `indigo`"
            :icon="state.showAnnotations ? `la:eye-slash` : `la:eye`"
            :label="
              state.showAnnotations
                ? t('common.comments.hideAllAnnotations')
                : t('common.comments.viewAllAnnotations')
            "
            :disable="!state.showAnnotations && !talkView?.annotationCount"
            @click="toggleAllAnnotations">
            <!-- -> How many there are to show: the passages still in the article, open and resolved -->
            <template #append>
              <w-badge
                v-if="talkView?.annotationCount > 0"
                class="page-talk-actions-count"
                rounded
                :color="dark.isActive ? `indigo-4` : `indigo`"
                :label="talkView.annotationCount" />
            </template>
          </w-btn>
        </div>
        <template v-else>
          <template v-if="showToc">
            <!-- TOC -->
            <div class="p-4 flex items-center">
              <w-icon class="me-2" name="la:stream" color="grey" />
              <!-- -> Its own string, not `common.page.toc`: this heading labels a column beside the
                 article and reads better short, where "Table of Contents" is the full name of the
                 thing and belongs where there is room for it -->
              <div class="text-caption text-grey-7">{{ t('common.page.contents') }}</div>
            </div>
            <div class="px-4 pb-4">
              <page-toc
                :nodes="pageStore.toc"
                :min-depth="pageStore.tocDepth.min"
                :max-depth="pageStore.tocDepth.max"
                :joined="tocJoinsArticleEdge"
                v-model:selected="state.tocSelected" />
            </div>
          </template>
          <!-- Tags -->
          <template v-if="showTags">
            <w-separator v-if="showToc" />
            <div
              class="p-4"
              @mouseover="state.showTagsEditBtn = true"
              @mouseleave="state.showTagsEditBtn = false">
              <div class="flex items-center">
                <w-icon class="me-2" name="la:tags" color="grey" />
                <div class="text-caption text-grey-7">{{ t('common.page.tags') }}</div>
                <w-space />
                <!--
                Rendered for whoever may save the page, and hidden with `visibility` rather than
                removed as the pointer comes and goes: `display: none` took the row's height with it,
                so the heading jumped 6px the moment the pointer arrived. `visibility` also keeps it
                out of the tab order and out of hit-testing while hidden, which `opacity: 0` on its own
                would not.

                It stays put while editing, because that is when it is the way back out.

                A reader gets no button at all -- `v-if`, not the same `visibility` treatment, because
                for them it is not a control that happens to be out of sight.
              -->
                <w-btn
                  v-if="canEditTags"
                  class="tags-edit-btn"
                  :class="{ 'is-hidden': !state.tagEditMode && !state.showTagsEditBtn }"
                  size="sm"
                  padding="none xs"
                  :icon="state.tagEditMode ? `la:check` : `la:pen`"
                  color="deep-orange-9"
                  flat
                  :label="
                    state.tagEditMode ? t('common.actions.exitEdit') : t('common.actions.edit')
                  "
                  no-caps
                  @click="state.tagEditMode = !state.tagEditMode" />
              </div>
              <page-tags class="mt-2" :edit="state.tagEditMode" />
            </div>
          </template>
          <template v-if="showRatings">
            <w-separator v-if="showToc || showTags" />
            <!-- Rating -->
            <div class="p-4 flex items-center">
              <w-icon class="me-2" name="la:star-half-alt" color="grey" />
              <div class="text-caption text-grey-7">{{ t('common.page.ratePage') }}</div>
            </div>
            <div class="px-4 pb-4">
              <template v-if="pageStore.rating.mode === `stars`">
                <w-rating
                  :model-value="pageStore.viewerRating"
                  icon="la:star"
                  active-icon="la:star-solid"
                  color="secondary"
                  size="sm"
                  :readonly="!canRate || state.ratingBusy"
                  @update:model-value="rate" />
                <div class="text-caption text-grey-7 mt-1">{{ ratingStarsCaption }}</div>
              </template>
              <div v-else class="flex items-center gap-2">
                <w-btn
                  class="acrylic-btn"
                  flat
                  no-caps
                  size="12px"
                  :icon="pageStore.viewerRating === 1 ? `mdi:thumb-up` : `la:thumbs-up`"
                  :color="pageStore.viewerRating === 1 ? `positive` : `secondary`"
                  :label="String(pageStore.rating.up)"
                  :aria-label="t('common.page.ratingThumbsUp')"
                  :aria-pressed="pageStore.viewerRating === 1"
                  :disable="!canRate || state.ratingBusy"
                  @click="rateThumb(1)">
                  <w-tooltip>{{ t('common.page.ratingThumbsUp') }}</w-tooltip>
                </w-btn>
                <w-btn
                  class="acrylic-btn"
                  flat
                  no-caps
                  size="12px"
                  :icon="pageStore.viewerRating === -1 ? `mdi:thumb-down` : `la:thumbs-down`"
                  :color="pageStore.viewerRating === -1 ? `negative` : `secondary`"
                  :label="String(pageStore.rating.down)"
                  :aria-label="t('common.page.ratingThumbsDown')"
                  :aria-pressed="pageStore.viewerRating === -1"
                  :disable="!canRate || state.ratingBusy"
                  @click="rateThumb(-1)">
                  <w-tooltip>{{ t('common.page.ratingThumbsDown') }}</w-tooltip>
                </w-btn>
              </div>
            </div>
          </template>
          <!-- Last Edited By -->
          <template v-if="showLastEditedBy">
            <w-separator v-if="showToc || showTags || showRatings" />
            <div class="p-4 flex items-center">
              <w-icon class="me-2" name="la:user-edit" color="grey" />
              <div class="text-caption text-grey-7">{{ t('common.page.lastEditedBy') }}</div>
            </div>
            <div class="px-4 pb-4">
              <router-link class="page-last-editor" :to="`/_user/${pageStore.authorId}`">
                <w-avatar size="24px" color="primary" text-color="white">
                  <img
                    v-if="pageStore.authorHasAvatar"
                    :src="`/_user/${pageStore.authorId}/avatar`"
                    alt="" />
                  <span v-else>{{ lastEditorInitial }}</span>
                </w-avatar>
                <span class="ms-2">{{ pageStore.authorName }}</span>
                <!-- -> The version that stands was written by an AI assistant on their behalf -->
                <w-badge
                  v-if="pageStore.editedVia === `mcp` && siteStore.showAiBadge"
                  class="ms-2"
                  color="purple"
                  rounded>
                  {{ t('common.page.aiBadge') }}
                  <w-tooltip>{{ t('common.page.aiBadgeHint') }}</w-tooltip>
                </w-badge>
              </router-link>
            </div>
          </template>
        </template>
      </div>
      <!-- -> Every action on it acts on a page: there is none here to edit, share, rate or delete.
              A base offers what it keeps of them in its own header, see `showBaseLayout` -->
      <page-actions-col
        v-if="!pageStore.notFound && !showBaseLayout"
        :side="railSide"
        :sidebar="sidebarCanCollapse ? tocSide : null" />
    </div>
    <!--
      What opens that panel, in the bottom-right corner -- the corner `MainLayout` gives to scroll-to-top,
      which stands down below 750px so that this can have it. Same position and the same `.corner-btn`
      shape (declared in `MainLayout`, which is always mounted above this view), so the two read as one
      button that changes what it does rather than as two buttons fighting for a corner.

      Not gated on having scrolled, as scroll-to-top is: the contents are how a reader decides where to go
      in a long page, and that is most useful before they have gone anywhere.
    -->
    <transition name="toc-open-btn">
      <div v-if="showTocPanelBtn" class="fixed bottom-0 right-0 z-30">
        <w-btn
          class="corner-btn corner-btn--right"
          icon="mdi:file-tree"
          color="primary"
          round
          size="md"
          :aria-label="t(`common.page.contents`)"
          :aria-expanded="tocPanelIsOpen"
          @click="openTocPanel" />
      </div>
    </transition>
    <side-dialog />
  </w-page>
</template>

<script setup>
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch
} from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'
import { dialog } from '@/composables/dialog'
import { confirmDiscardUnsaved, useEditorBuffer } from '@/composables/editorBuffer'
import {
  exposeChromeHeight,
  trackChromeScroll,
  useCollapsingChrome
} from '@/composables/collapsingChrome'
import { useMeta } from '@/composables/meta'
import { useMinWidth } from '@/composables/screen'
import { usePageSidebar } from '@/composables/pageSidebar'
import { usePageScripts } from '@/composables/pageScripts'
import { notify } from '@/composables/notify'
import { templateErrorMessage } from '@/helpers/pageTemplates'
import { withViewTransition } from '@/composables/viewTransition'
import { loading } from '@/composables/loading'
import { pageProgress } from '@/composables/pageProgress'
import { scrollToAnchor, scrollToAnchorWhenReady } from '@/helpers/anchors'
import { recalledScroll, rememberScroll, restoreScrollWhenReady } from '@/helpers/scrollMemory'
import { clearHighlights, indexText, locateAnchor } from '@/helpers/annotations'
import {
  buildMatcher,
  linkTerms,
  markGlossaryLinks,
  termByName,
  unlinkTerms
} from '@/helpers/glossaryLinker'
import { glossaryLinkTarget, withGlossary } from '@/helpers/glossaryUrl'
import { decodeUrlPath, isPagePath, splitLocalePath } from '@/helpers/pagePaths'
import {
  enhanceRenderedContent,
  resolveContentClick,
  routableHref
} from '@/helpers/renderedContent'
import { flattenToc } from '@/helpers/toc'
import { parseBlog } from '@/helpers/pageBlog'

import { useCommonStore } from '@/stores/common'
import { useEditorStore } from '@/stores/editor'
import { useFlagsStore } from '@/stores/flags'
import { useGlossaryStore } from '@/stores/glossary'
import { useNotificationsStore } from '@/stores/notifications'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import FooterNav from '@/components/FooterNav.vue'
import LoadingGeneric from '@/components/LoadingGeneric.vue'
import PageActionsCol from '@/components/PageActionsCol.vue'
import PageHeader from '@/components/PageHeader.vue'
import PageRedirect from '@/components/PageRedirect.vue'
import PageTags from '@/components/PageTags.vue'
import PageToc from '@/components/PageToc.vue'
import PageUnlockDialog from '@/components/PageUnlockDialog.vue'
import PageViewTabs from '@/components/PageViewTabs.vue'
import SideDialog from '@/components/SideDialog.vue'
import SiteBanner from '@/components/SiteBanner.vue'

/*
  Neither of these is wanted by a page view that has no comments, and the talk view brings a markdown
  renderer with it -- so they are fetched when a site actually uses a provider rather than shipped in
  the chunk every reader downloads to read a page.
*/
const PageTalk = defineAsyncComponent({
  loader: () => import('@/components/PageTalk.vue'),
  loadingComponent: LoadingGeneric
})
const PageCommentsEmbed = defineAsyncComponent(() => import('@/components/PageCommentsEmbed.vue'))
/* -> Likewise, and only once somebody actually starts annotating, or asks to see the annotations */
const PageAnnotator = defineAsyncComponent(() => import('@/components/PageAnnotator.vue'))
const PageAnnotationsLayer = defineAsyncComponent(
  () => import('@/components/PageAnnotationsLayer.vue')
)
/*
  Likewise on demand: what links to a page is a list nobody is looking at until they ask for it, and
  it is a request as well as a chunk -- see the note on the tab's missing badge in `PageViewTabs.vue`.
*/
const PageLinks = defineAsyncComponent({
  loader: () => import('@/components/PageLinks.vue'),
  loadingComponent: LoadingGeneric
})
/*
  A blog's two halves, likewise on demand: a page written with the `blog` editor is one page of a
  wiki, and every other reader of every other page would otherwise be downloading a listing, a tag
  cloud and an archive they will never see.
*/
const PageBlog = defineAsyncComponent({
  loader: () => import('@/components/PageBlog.vue'),
  loadingComponent: LoadingGeneric
})
const PageBlogSidebar = defineAsyncComponent(() => import('@/components/PageBlogSidebar.vue'))
/*
  A feedback board's two halves and an idea's head, on demand for the same reason: a wiki with no board
  has no reader who needs any of them.
*/
const PageFeedback = defineAsyncComponent({
  loader: () => import('@/components/PageFeedback.vue'),
  loadingComponent: LoadingGeneric
})
const PageFeedbackSidebar = defineAsyncComponent(
  () => import('@/components/PageFeedbackSidebar.vue')
)
const PageFeedbackIdea = defineAsyncComponent(() => import('@/components/PageFeedbackIdea.vue'))
// -> Loaded the first time somebody opens a base, never on an instance that has none
const PageBase = defineAsyncComponent({
  loader: () => import('@/components/PageBase.vue'),
  loadingComponent: LoadingGeneric
})
const PageBanner = defineAsyncComponent(() => import('@/components/PageBanner.vue'))
const PageLifecycleBanner = defineAsyncComponent(
  () => import('@/components/PageLifecycleBanner.vue')
)
// -> Only on a missing page, and only where the site has it turned on
const PageFolderChildren = defineAsyncComponent(() => import('@/components/PageFolderChildren.vue'))

/* -> Brings the definition renderer with it, which a reader of a wiki with no glossary never needs */
const PageGlossaryCard = defineAsyncComponent(() => import('@/components/PageGlossaryCard.vue'))

const editorComponents = {
  markdown: defineAsyncComponent({
    loader: () => import('../components/EditorMarkdown.vue'),
    loadingComponent: LoadingGeneric
  }),
  /*
    Its chunk carries Asciidoctor, which is about as large as the whole markdown pipeline -- so it is
    fetched the first time somebody opens this editor and never at all on an instance that has no
    AsciiDoc pages. Nothing else in the app imports `renderers/asciidoc`, which is what keeps that
    true; the headless renderer reaches it through a dynamic import for the same reason.
  */
  asciidoc: defineAsyncComponent({
    loader: () => import('../components/EditorAsciidoc.vue'),
    loadingComponent: LoadingGeneric
  }),
  /*
    Its chunk carries React as well as Excalidraw, which is the largest thing this app loads on demand
    -- so it is fetched the first time somebody opens a drawing and never at all on an instance that
    has none. Nothing else in the app imports React, which is what keeps that true; a READER of a
    drawing is served the SVG the editor exported at save time and comes nowhere near this.
  */
  excalidraw: defineAsyncComponent({
    loader: () => import('../components/EditorExcalidraw.vue'),
    loadingComponent: LoadingGeneric
  }),
  visual: defineAsyncComponent({
    loader: () => import('../components/EditorVisual.vue'),
    loadingComponent: LoadingGeneric
  }),
  redirect: defineAsyncComponent({
    loader: () => import('../components/EditorRedirect.vue'),
    loadingComponent: LoadingGeneric
  }),
  blog: defineAsyncComponent({
    loader: () => import('../components/EditorBlog.vue'),
    loadingComponent: LoadingGeneric
  }),
  base: defineAsyncComponent({
    loader: () => import('../components/EditorBase.vue'),
    loadingComponent: LoadingGeneric
  }),
  feedback: defineAsyncComponent({
    loader: () => import('../components/EditorFeedback.vue'),
    loadingComponent: LoadingGeneric
  })
}

// STORES

const commonStore = useCommonStore()
const editorStore = useEditorStore()
const flagsStore = useFlagsStore()
const glossaryStore = useGlossaryStore()
const notificationsStore = useNotificationsStore()
const pageStore = usePageStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// ROUTER

const router = useRouter()
const route = useRoute()

// I18N

const { t, locale } = useI18n()

// COMPOSABLES

const dark = useDark()

/*
  The page's own CSS and Javascript, from the properties panel. Nothing to hold onto -- it follows the
  page store on its own, for as long as this view is mounted.
*/
usePageScripts()

/*
  What is typed into the editor, kept in this browser until it is saved and offered back if it never
  is. Here because this is what mounts the editors; it follows the editor store on its own.
*/
useEditorBuffer()

// META

/*
  A getter, not a plain object: the page's title is not known when this runs. The view is mounted for
  the path, and the title arrives with the page a moment later -- read once, it was always the empty
  string, so the tab showed nothing but the site name the template appends. It has to keep up with
  every navigation after that too, since the view is reused rather than remounted.
*/
useMeta(() => ({
  title: pageStore.title
}))

// DATA

const state = reactive({
  showSideDialog: false,
  sideDialogComponent: null,
  showGlobalDialog: false,
  globalDialogComponent: null,
  showTagsEditBtn: false,
  tagEditMode: false,
  tocSelected: null,
  /**
   * Whether the contents panel has been slid open. Only consulted below 750px, where the contents are a
   * panel over the article rather than a column beside it.
   */
  tocPanelOpen: false,
  /** A rating is on its way to the server, which holds the controls still until it answers. */
  ratingBusy: false,
  /**
   * Which view the reader is on: `article`, `talk` or `links`.
   *
   * Local to the view rather than in the store, and re-read from the URL on every page change:
   * arriving at a page means arriving at what it says, and a reader who went to read one discussion
   * has not asked to land on the discussion of the next page they open -- unless the link they
   * followed said so, which is what `#talk` is (see `viewFromHash`).
   */
  view: viewFromHash(),
  /**
   * Whether passages of the article are being picked for a comment -- see `PageAnnotator.vue`. Never
   * carried from one page to the next: the passages are ranges into this page's render.
   */
  annotating: false,
  /**
   * Whether every annotation is painted over the article -- View All Annotations. Stays on across the
   * two views until it is turned off, and off again on another page, whose annotations these are not.
   */
  showAnnotations: false,
  /**
   * Bumped whenever the glossary links in the article change under the same render, which the
   * annotation components find their passages again on -- see `helpers/glossaryLinker.js`.
   */
  contentRevision: 0,
  /** An annotation to scroll to with its note open, once the layer has found it. */
  revealAnnotationId: null
})
const pageContents = ref(null)
const glossaryCard = ref(null)
/** The article column, which is what scrolls -- see `scrollPageToTop`. */
const pageScroller = ref(null)
/** The Talk view while it is on screen, for the New Comment button in the column beside it. */
const talkView = ref(null)
/** An idea's discussion, under its article, which a status change may have just posted into. */
const inlineTalk = ref(null)
/** The annotator while it is open, which knows whether leaving would throw anything away. */
const annotator = ref(null)

// COMPUTED

/**
 * Below 750px, where the contents stop being a column beside the article and become a panel over it.
 *
 * This view's own threshold: at 200px (see `$toc-narrow-max`) the column still costs a third of a 600px
 * window, and an article is what the reader came for. `MainLayout` has to agree with it — that is where
 * scroll-to-top gives up this corner — and so does `$toc-overlay-max` in the stylesheet below.
 */
const isAtLeast750 = useMinWidth(750)
const { collapsed: sidebarCollapsed } = usePageSidebar()
const tocIsPanel = computed(() => !isAtLeast750.value)

/*
  The side of the article the contents column is on, for the page's locale -- the one the column is
  written in. The theme's `tocPosition`, unless the theme swaps it for a right-to-left locale.
*/
const tocSide = computed(() => siteStore.tocSide(pageStore.locale))

/** Whether the contents panel is on screen. Never true while the contents are a column. */
const tocPanelIsOpen = computed(() => tocIsPanel.value && showSidebar.value && state.tocPanelOpen)

/*
  The opener: only where the contents are a panel, only on a page that has one to show, and not while it is
  already open -- the scrim is what closes it then, and the button would be behind the panel in any case.
*/
const showTocPanelBtn = computed(() => tocIsPanel.value && showSidebar.value && !state.tocPanelOpen)

/*
  Whether the sidebar is a column the reader may fold into the actions rail: only while it is a column.
  Below 750px it is already out of the way until asked for, and the choice made on a wide window is
  kept for when it is one again rather than applied to the panel.
*/
const sidebarCanCollapse = computed(() => showSidebar.value && !tocIsPanel.value)
const sidebarIsCollapsed = computed(() => sidebarCanCollapse.value && sidebarCollapsed.value)

/*
  The side of the page the actions rail is on (`PageActionsCol`): the far end from where the interface's
  text starts, so the right read left to right and the left read right to left. It is chrome, so it is
  the INTERFACE's direction that decides, as it is for the breadcrumbs and the header.

  Always the right while an editor is open: every editor's bar steps into the rail as brickwork at its
  right-hand end (`css/_bricks.scss`), and lays out its own insert rail and preview on that understanding.
*/
const railSide = computed(() =>
  !editorStore.isActive && siteStore.localeDir(commonStore.locale) === 'rtl' ? 'left' : 'right'
)

/*
  Whether the article column's edge (`.page-article-col`) is down its LEFT side. The edge is drawn
  against the contents while they are a column beside the article, and against the actions rail
  otherwise -- with nothing to show in the contents, with the contents folded into the rail, or below
  750px where they are a panel over the article instead, it is the rail that closes the article's far
  side.
*/
const articleEdgeIsLeft = computed(() =>
  sidebarCanCollapse.value && !sidebarIsCollapsed.value
    ? tocSide.value === 'left'
    : railSide.value === 'left'
)

/*
  Whether the contents rail runs out to meet the article column's edge -- which is only beside it while
  the contents are a column, and the panel has a shadow rather than an edge to meet.

  The rail is on the side the labels start from, so it meets the edge only where that is the side facing
  the article: a column on the right read left to right, or one on the left read right to left. In the
  other two the rail is on the column's far side and there is nothing for it to turn out and meet.
*/
const tocJoinsArticleEdge = computed(() => {
  if (tocIsPanel.value) {
    return false
  }
  const isRtl = siteStore.localeDir(pageStore.locale) === 'rtl'
  return tocSide.value === 'left' ? isRtl : !isRtl
})

/**
 * Whether the page on screen is a blog's front page, which is drawn as its posts rather than as an
 * article -- see `PageBlog.vue`. A blog POST is an ordinary page and is not this.
 */
const isBlog = computed(() => pageStore.editor === 'blog')

/**
 * Whether the page on screen is a feedback board's front page, drawn as its ideas rather than as an
 * article -- see `PageFeedback.vue`. An idea on the board is an ordinary page and is not this.
 */
const isFeedbackBoard = computed(() => pageStore.editor === 'feedback')

/**
 * Whether the page on screen is an idea on a feedback board: an article with the board's head over it
 * and its discussion under it. The server says so with the page, since which pages are ideas is where
 * they sit (`feedback` on the page payload).
 */
const isIdea = computed(() => Boolean(pageStore.feedback) && !pageStore.notFound)

/**
 * Whether the column is held to a measure in the middle (`.is-centered`, see `_page-chrome.scss`):
 * where the theme asks for it, and always on an idea, whose head, body and discussion read as one
 * short piece rather than as an article running to the column's edges.
 */
const isCentered = computed(() => siteStore.theme.contentWidth === 'centered' || isIdea.value)

/**
 * Whether the page on screen is a redirection, which is a page with nowhere to read: it takes the
 * reader on rather than showing them anything -- see `PageRedirect.vue`, which is drawn in place of
 * the article column entirely.
 *
 * Its own computed rather than the comparison written out at each site, because three things now ask
 * it and they have to keep agreeing: the two view tabs and the sidebar.
 */
const isRedirect = computed(() => pageStore.editor === 'redirect')

/**
 * Whether the page is a base: tables of records edited in place, drawn instead of the article column
 * and across its whole width -- no contents, tags or rating column beside a grid. See `PageBase.vue`.
 */
const isBase = computed(() => pageStore.editor === 'base')

/*
  Whether a base is on screen as a base: its own layout, a header of its own (`BasePageHeader.vue`) in
  place of the page header and the actions rail, which are about an article -- Edit, Print, a rail of
  things to do to a page's text. What it keeps of them is in that header.

  Not while its editor is open, which for a base is only ever while one is being CREATED -- an
  existing base is never opened in an editor (`pageEdit` refuses, and `/_edit/...` is sent back to
  the base) -- with the page header's Create and the rail's Page Properties. Nor for a base still
  waiting for its password, which is the lock screen like any page's.
*/
const showBaseLayout = computed(
  () => isBase.value && !editorStore.isActive && !pageStore.isLocked && !pageStore.notFound
)

/**
 * Whether a blog wants the column beside its listing at all.
 *
 * Its own question, because the blog's front page decides it rather than the page properties the
 * three ordinary sections answer to: an author who turned off both the tag cloud and the archive
 * asked for a blog with no sidebar, and drawing an empty strip beside the posts is not that.
 */
const blogWantsSidebar = computed(() => {
  const sidebar = parseBlog(pageStore.content).sidebar
  return sidebar.tags || sidebar.archive
})

const showSidebar = computed(() => {
  return (
    pageStore.showSidebar &&
    siteStore.showSidebar &&
    siteStore.theme.tocPosition !== 'off' &&
    !editorStore.isActive &&
    // -> Contents, tags and a rating, all of a page that is not there
    !pageStore.notFound &&
    // -> Nor of one nobody stays on: a redirection has no headings to list and is gone in a moment
    !isRedirect.value &&
    // -> A base takes the column's whole width for its grid
    !isBase.value &&
    // -> A blog keeps the column but fills it with its own thing, and only where it asked for one
    (!isBlog.value || blogWantsSidebar.value) &&
    // -> And only with something to put in it: an empty strip beside a short page takes room from
    //    the article, and below 750px it was a corner button opening a scrim with no panel on it
    (isBlog.value ||
      isFeedbackBoard.value ||
      activeView.value === 'talk' ||
      showToc.value ||
      showTags.value ||
      showRatings.value ||
      showLastEditedBy.value)
  )
})

/**
 * Whether the header's icon is lined up with the start of the body below it rather than with the
 * window's edge: wherever the body is held to a measure in the middle of the article column -- a
 * feedback board, and every page that `isCentered` (an idea, or any page under the theme's Centered
 * content width) -- so that a header starting far to the left of it would read as belonging to
 * something else. Not in the editor, which replaces the column the body is in.
 */
const alignsHeader = computed(
  () => (isFeedbackBoard.value || isCentered.value) && !editorStore.isActive && !pageStore.notFound
)

/**
 * Where the body sits under the header, in px: how far in from the header's starting edge it starts
 * (`inset`) and how wide it is (`width`), so that the icon starts where it does and the title and
 * description end where it does. Null where the header is not aligned -- see `measureHeaderBounds`.
 */
const headerBounds = ref(null)
let headerBoundsObserver = null

/**
 * Measured rather than worked out in CSS: the header spans the whole row -- the contents column, the
 * actions rail -- where the body is centred in the article column alone, after its scrollbar. Each of
 * those has a width of its own that changes with the window and the theme, and a stylesheet cannot
 * know the scrollbar's at all.
 *
 * Against `.page-container` rather than the header itself, which has the same two edges: the row is a
 * plain element, where a component's `$el` is not reliably its root.
 */
function measureHeaderBounds() {
  const scroller = pageScroller.value?.$el
  const row = scroller?.closest('.page-container')
  const body = scroller?.querySelector(
    isFeedbackBoard.value ? '.page-feedback-frame' : '.page-measure'
  )
  if (!alignsHeader.value || !row || !body) {
    headerBounds.value = null
    return
  }
  const rowRect = row.getBoundingClientRect()
  const bodyRect = body.getBoundingClientRect()
  // -> From the header's starting side, which is the interface's: see `PageHeader.vue`
  const inset = Math.round(
    siteStore.localeDir(commonStore.locale) === 'rtl'
      ? rowRect.right - bodyRect.right
      : bodyRect.left - rowRect.left
  )
  const width = Math.round(bodyRect.width)
  // -> Only when it moved: a fresh object every time would re-render the header on every resize tick
  if (headerBounds.value?.inset !== inset || headerBounds.value?.width !== width) {
    headerBounds.value = { inset, width }
  }
}

/*
  Watching two boxes, because neither alone sees everything that moves the body. A callback runs after
  layout and before paint, so the header never shows at the wrong inset for a frame.

  - The padded box inside the scroller (`.page-container-body`), which is the column's width: the
    window, the contents column coming and going (it does on leaving the editor), a scrollbar. The box
    that holds the body cannot stand in for it: held to a measure, it keeps its width while the column
    changes around it, and only MOVES -- which a ResizeObserver does not report.
  - The box that holds the body (`.page-measure`), for the board or idea arriving: both are loaded on
    demand, so the first measurement finds nothing there yet, and the padded box -- at least as tall as
    the column -- does not change size when a short one turns up.
*/
watch(
  // -> `null` rather than `false` when not aligning: `?.` below guards against null, not against false
  () => (alignsHeader.value ? (pageScroller.value?.$el ?? null) : null),
  (scroller) => {
    headerBoundsObserver?.disconnect()
    headerBoundsObserver = null
    headerBounds.value = null
    const boxes = ['.page-container-body', '.page-measure']
      .map((selector) => scroller?.querySelector(selector))
      .filter(Boolean)
    if (boxes.length > 0) {
      headerBoundsObserver = new ResizeObserver(measureHeaderBounds)
      for (const box of boxes) {
        headerBoundsObserver.observe(box)
      }
    }
  },
  { flush: 'post' }
)

onBeforeUnmount(() => headerBoundsObserver?.disconnect())

/*
  Whether there is a contents SECTION, heading and separator included -- not just whether the page
  asked for one. A page with no headings, or whose depth settings leave nothing to list, would
  otherwise show "Contents" over an empty space. Asked of the same helper the list itself draws from,
  so the two can never disagree about whether a row survives.
*/
const showToc = computed(() => {
  if (!pageStore.showToc) {
    return false
  }
  return (
    flattenToc(pageStore.toc, {
      minDepth: pageStore.tocDepth.min,
      maxDepth: pageStore.tocDepth.max
    }).length > 0
  )
})
/*
  Same question for the tags, and for the same reason: `showTags` is what the page ASKED for, and on a
  page carrying none that left a "Tags" heading over an empty space.

  Held open while the tag editor is in use, so that removing the last tag does not take the field being
  typed into away with it. That only arises mid-edit -- with no tags to start from there is no edit
  button to reach the mode through.
*/
const showTags = computed(() => {
  return pageStore.showTags && (pageStore.tags?.length > 0 || state.tagEditMode)
})
/*
  Both switches have to be on: the site's ratings mode under General -> Features, and the page's own
  `allowRatings`. The server has already combined them -- `rating` comes back null otherwise -- and
  it is also what says which scale is in force, so that is what is read here.
*/
const showRatings = computed(() => {
  // -> Not on an idea, whose vote is in its head -- and a thumb down beside an upvote would contradict it
  return Boolean(pageStore.rating) && pageStore.allowRatings && !isIdea.value
})
/*
  A logged in reader who may read the page. Only an account can rate, since one opinion per person
  needs a person to hang it on.
*/
const canRate = computed(() => {
  return userStore.authenticated && userStore.pagePermissions.includes('read:pages')
})
const ratingStarsCaption = computed(() => {
  const { count, average } = pageStore.rating
  const total = t('common.page.ratingCount', count)
  if (count < 1) {
    return total
  }
  const formatted = new Intl.NumberFormat(locale.value, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  }).format(average)
  return `${t('common.page.ratingAverage', { average: formatted })} · ${total}`
})
/*
  Both switches have to be on: the site's under General -> Features, and the page's own in its
  properties dialog. `authorId` is the account that saved the version that stands -- every save moves
  it -- so it is the last editor rather than whoever created the page.
*/
const showLastEditedBy = computed(() => {
  return (
    siteStore.features.lastEditedBy && pageStore.showLastEditedBy && Boolean(pageStore.authorId)
  )
})
const lastEditorInitial = computed(() => {
  return (pageStore.authorName || '?').trim().charAt(0).toUpperCase()
})
/*
  Whether this user may save a change to the page. Editing the tags is a save -- they go up with the
  rest of the page rather than through an endpoint of their own -- so the test is the pair the PATCH
  route accepts: `write:pages` or `manage:pages`.

  Read off `pagePermissions` rather than through `userStore.can()`, which asks a broader question: the
  group-wide list from `whoami` says what a user may do somewhere, and the rules decide where. What
  they may do HERE is what `pages/userPermissions` answers, and it is the same authority the PATCH
  route itself consults.
*/
const canEditPage = computed(() =>
  ['write:pages', 'manage:pages'].some((permission) =>
    userStore.pagePermissions.includes(permission)
  )
)

/*
  Whether this user may edit the TAGS, which takes one permission more than saving the page does.
  Assigning a tag is what decides which rules a page falls under, so it is granted apart from writing
  the page -- and both are needed here, since the tags travel up with the page and the PATCH route
  asks for both in turn.
*/
const canEditTags = computed(
  () => canEditPage.value && userStore.pagePermissions.includes('write:tags')
)

/*
  Whether the missing-page screen offers to create the page. `write:pages` at THIS path, from the same
  list as the tag button above: page rules are written against paths, not against pages, so they answer
  for one that does not exist yet — and it is the check the create endpoint itself makes. The group-wide
  list would say "may write pages somewhere", which is how a button ends up leading to a 403.

  The editor is part of the answer: creating a page opens one, and markdown is the only editor this
  view can mount. A site with it switched off has nothing to open, so the screen says the page is
  missing and leaves it at that.
*/
const canCreatePage = computed(
  () => userStore.pagePermissions.includes('write:pages') && siteStore.editors.markdown
)

/*
  Whether this page has a talk page to switch to.

  Five things, and all five have to hold. The site must be using the wiki's OWN comments provider --
  every other one is a widget under the article, not a second view of the page. The page must take
  comments at all, which is the switch in its properties dialog. The reader must hold `read:comments`
  HERE, from the page rules rather than from the group-wide list, since that is what the endpoint
  behind the tab will check. The page has to exist: an empty path has nothing to discuss. And it must
  not be waiting for its password: the discussion is behind that with the body, and the server
  refuses it until the page is unlocked -- after which the page is loaded again, unlocked, and the tab
  is there.

  With no tab, the article is simply the view, which is why everything below tests
  `activeView` rather than the view alone -- see the computed below it.
*/
const showTalkTab = computed(
  () =>
    siteStore.comments.isBuiltIn &&
    pageStore.allowComments &&
    !pageStore.notFound &&
    !pageStore.isLocked &&
    !editorStore.isActive &&
    // -> A blog's front page is a listing rather than an article: there is nothing here to discuss,
    //    and the discussion a reader wants belongs on the post they are reading
    !isBlog.value &&
    // -> A board's likewise; and an idea's discussion is under it rather than on a tab of its own --
    //    see `showInlineTalk`
    !isFeedbackBoard.value &&
    !isIdea.value &&
    /*
      Nor a redirection, for a stronger version of the same reason: it is a doorway rather than a
      page, the reader is on their way through it, and the discussion they want is about wherever it
      leads. There is no article column for a second view to sit beside either -- `PageRedirect`
      replaces it -- so the strip was chrome over a page nobody is reading.
    */
    !isRedirect.value &&
    /*
      Nor a base, whose tables are a workspace rather than an article: the strip over a grid was a row
      of chrome above the base's own tabs. Its records are what is discussed, each in its own panel
      (`BaseRecordPanel.vue`).
    */
    !isBase.value &&
    userStore.pagePermissions.includes('read:comments')
)

/*
  Whether this page has a list of what points at it to switch to.

  The same two switches the talk tab has, and in the same order: the site's own, under General →
  Features, and then the page's, from its properties dialog. Both only decide whether the tab is
  DRAWN -- what links to what is recorded by every save regardless, so either one going back on shows
  a complete list rather than an empty one.

  No permission to ask about beyond that: a reader looking at the page already holds `read:pages` on
  it, which is the whole of what the endpoint behind the tab wants, and which pages are IN the list is
  filtered per reader by the server.

  A page still waiting for its password is excluded: the server refuses this for a locked page, as it
  refuses its history, and a tab that answers 403 when it is opened is worse than no tab.
*/
const showLinksTab = computed(
  () =>
    siteStore.features.backlinks &&
    pageStore.allowBacklinks &&
    !pageStore.notFound &&
    !pageStore.isLocked &&
    !editorStore.isActive &&
    // -> As above: the strip is gone on a blog, and a tab with no strip to sit in cannot be reached
    !isBlog.value &&
    !isFeedbackBoard.value &&
    // -> And on a redirection or a base, each drawn in place of the column the tab would switch
    !isRedirect.value &&
    !isBase.value &&
    Boolean(pageStore.id)
)

/*
  The view actually on screen, which is the one asked for only where it exists.

  `state.view` is what the URL and the strip say; this is what is drawn. The two differ whenever a
  fragment names a view this page does not have -- `#talk` on a page with comments switched off,
  `#links` while the editor is open -- and without the coercion that is a column with nothing in it,
  since each view is drawn on its own condition and none of them would match.
*/
const activeView = computed(() => {
  if (state.view === 'talk' && showTalkTab.value) {
    return 'talk'
  }
  if (state.view === 'links' && showLinksTab.value) {
    return 'links'
  }
  return 'article'
})

/*
  -> The one change that moves the body without resizing it: the contents column changing sides.
  Down here rather than beside the header measurement it serves because a watch reads its source at
  once, and `articleEdgeIsLeft` goes through `showSidebar` to the section switches and `activeView`,
  none of which exist until just above.
*/
watch(articleEdgeIsLeft, () => nextTick(measureHeaderBounds))

/*
  -> Collapsing chrome
  The breadcrumbs and the page header giving way to the article as it is scrolled, along with the
  layout's site header below desktop width -- `composables/collapsingChrome.js` has the why, the how,
  and what goes at which size. Driven by the article column, which is what scrolls. Not in the editor,
  which has a toolbar of its own to keep in view and no article column for this to follow.

  Back out on every page and every switch of view: what was scrolled to is gone, and the reader arriving
  at the top of something new should see what it is and where it sits.
*/
const {
  tier: chromeTier,
  isCollapsed: isChromeCollapsed,
  expand: expandChrome
} = useCollapsingChrome()
const isChromeActive = computed(() => !editorStore.isActive)
const breadcrumbBar = ref(null)

trackChromeScroll(() => pageScroller.value?.$el)
exposeChromeHeight(() => breadcrumbBar.value)

watch(
  () => [route.path, activeView.value, editorStore.isActive],
  () => expandChrome()
)

/*
  An idea's discussion, drawn under its article: the Talk tab's conditions, with the idea in place of
  the tab. Nothing is offered to annotate it from -- an idea is discussed, not marked up -- and the
  server refuses annotations on one besides.
*/
const showInlineTalk = computed(
  () =>
    isIdea.value &&
    // -> Part of the idea, so it goes with it when the reader switches to the links list
    activeView.value === 'article' &&
    siteStore.comments.isBuiltIn &&
    pageStore.allowComments &&
    !pageStore.isLocked &&
    !editorStore.isActive &&
    userStore.pagePermissions.includes('read:comments')
)

/** Annotating, which is only ever done over the article. */
const isAnnotating = computed(() => state.annotating && activeView.value === 'article')

/*
  The other providers, at the bottom of the article. No permission check: what a third-party widget
  shows and to whom is that provider's own business, and this wiki's page rules say nothing about an
  account somewhere else. The page's own switch still applies -- an author who turned comments off
  meant it whichever provider is in use.
*/
const showCommentsEmbed = computed(
  () =>
    Boolean(siteStore.comments.provider) &&
    !siteStore.comments.isBuiltIn &&
    activeView.value === 'article' &&
    pageStore.allowComments &&
    !pageStore.notFound &&
    !editorStore.isActive
)

const relationsLeft = computed(() => {
  return pageStore.relations ? pageStore.relations.filter((r) => r.position === 'left') : []
})
const relationsCenter = computed(() => {
  return pageStore.relations ? pageStore.relations.filter((r) => r.position === 'center') : []
})
const relationsRight = computed(() => {
  return pageStore.relations ? pageStore.relations.filter((r) => r.position === 'right') : []
})
/**
 * The page's last edit, `{ at, name }`. For a base, its last change when that is later than the page's
 * own last save -- a base's records are what it is edited for, and they change without the page
 * being saved -- kept live as changes arrive (`pageStore.baseLastEdit`, which `PageBase.vue` keeps:
 * read from there rather than from the base store, which would bring the base's code into every
 * page). Named only for a base, which has no "Last edited by" sidebar, and under the switches that
 * sidebar answers to.
 */
const lastEdit = computed(() => {
  const change =
    isBase.value && pageStore.baseLastEdit?.pageId === pageStore.id ? pageStore.baseLastEdit : null
  const later =
    change &&
    (!pageStore.updatedAt ||
      Temporal.Instant.compare(
        Temporal.Instant.from(change.at),
        Temporal.Instant.from(pageStore.updatedAt)
      ) > 0)
  if (later) {
    return { at: change.at, name: change.name }
  }
  return { at: pageStore.updatedAt, name: pageStore.authorName }
})
const lastModified = computed(() => {
  return lastEdit.value.at ? userStore.formatDateTime(t, lastEdit.value.at) : 'N/A'
})
const lastEditorName = computed(() =>
  isBase.value && siteStore.features.lastEditedBy && pageStore.showLastEditedBy
    ? lastEdit.value.name
    : ''
)

/** The blog this page is a post of, as a route on this site. Null-safe: the line is `v-if`'d on it. */
const blogHref = computed(
  () => `${siteStore.localeUrlPrefix(pageStore.locale)}/${pageStore.blog?.path ?? ''}`
)

/** The chevron between two crumbs points down the trail, which right to left is to the left. */
const crumbSeparator = computed(() =>
  siteStore.localeDir(commonStore.locale) === 'rtl' ? 'la:angle-left' : 'la:angle-right'
)

/**
 * The trail the breadcrumb bar draws, root first. The Home crumb is prepended here rather than
 * written into the markup, so the bar takes a single flat list.
 */
const breadcrumbs = computed(() => [
  // -> The home of the page's own locale, as every crumb after it is: a bare `/` is the primary's
  {
    key: 'home',
    icon: 'la:home',
    to: `${siteStore.localeUrlPrefix(pageStore.locale)}/`,
    ariaLabel: 'Home',
    tooltip: 'Home'
  },
  ...pageStore.breadcrumbs.map((brd) => ({
    key: brd.id,
    icon: brd.icon,
    label: brd.title,
    ariaLabel: brd.title,
    to: brd.path
  }))
])

// WATCHERS

/*
  The copy buttons on code blocks are part of the content, so they are re-added whenever the content
  is. Keyed on the render rather than on the route: it arrives after the page has already mounted, and
  it is replaced again on every save without the route moving at all.

  And on the element it is drawn into, which is not there at all while the editor is open: the render
  changes as the author types, with nowhere to draw it, and is the same render once Save puts the
  article back -- so keyed on the render alone, a page came back from its editor without its copy
  buttons, its heading links or its glossary terms until it was loaded again. Both steps leave alone
  what they have already done, so the two arriving together costs nothing.
*/
watch(
  () => [pageStore.render, pageContents.value],
  () => {
    nextTick(() => {
      enhanceRenderedContent(pageContents.value)
      applyGlossaryLinks()
    })
  },
  { immediate: true }
)

/*
  -> Glossary
  Terms are linked in the article as it is drawn, in this browser (spec §9; `helpers/glossaryLinker.js`):
  again whenever the render is, and whenever anything that decides it changes -- a term saved in the
  overlay over this page, which bumps the store's revision, or a login that changes what may be read.
*/
const glossaryReadable = computed(
  () =>
    siteStore.features.glossary &&
    glossaryStore.enabled &&
    glossaryStore.readableLocales.includes(pageStore.locale)
)
const glossaryAutoLink = computed(
  () =>
    glossaryReadable.value && siteStore.features.glossaryAutoLink && pageStore.allowGlossaryLinks
)

watch(
  () => glossaryStore.accessKey,
  () => {
    glossaryStore.ensureAccess()
  },
  { immediate: true }
)

watch(
  () => [glossaryStore.revision, glossaryReadable.value, glossaryAutoLink.value],
  () => applyGlossaryLinks()
)

/*
  Back to whatever the URL asks for on every page change, which is the article unless the link named
  the discussion. Reading a discussion is something a reader asked for on ONE page; carrying the view
  over by itself would mean that following a link out of a talk page lands on the next page's talk
  page rather than on the page itself.
*/
watch(
  () => pageStore.id,
  () => {
    state.view = viewFromHash()
    // -> Whatever was being annotated was in the page that has just been left
    state.annotating = false
    clearHighlights()
  }
)

/*
  View All Annotations goes off whenever the reader goes anywhere: another page, and the editor too.
  The editor is the same page at another path (`/_edit/...`), so the page id above does not move --
  but it replaces the article the passages were found in, and the layer left mounted over it would
  be listening to an element that is gone. A hash moving within the page is not going anywhere.
*/
watch(
  () => route.path,
  () => {
    state.showAnnotations = false
    state.revealAnnotationId = null
  }
)

/*
  Leaving the page while annotating throws away whatever was picked, so the reader is asked first.
  Only a change of PATH counts: a heading picked from the contents, or a footnote followed, moves the
  hash and leaves the reader exactly where the passages are.
*/
async function guardAnnotations(to, from) {
  if (!state.annotating || to.path === from.path) {
    return true
  }
  if (!(await confirmStopAnnotating())) {
    return false
  }
  state.annotating = false
  return true
}

onBeforeRouteLeave(guardAnnotations)
onBeforeRouteUpdate(guardAnnotations)

/*
  Leaving the editor with unsaved edits throws them away, so the author is asked first: a link in the
  sidebar, Back, a click on the logo. Leaving is going somewhere else -- a change of query or hash is
  the same editor still -- and a create route being put in place by `pageCreate` itself is not leaving
  anything (`ignoreRouteChange`).

  Saying yes is discarding, and is settled as one before the navigation goes on, so that the browser
  buffer does not keep what the author has just said to throw away. Everything that leaves the editor
  on purpose -- a save, Discard, a submitted suggestion -- settles first for the same reason, and so
  never reaches this question. A full unload is asked by the browser instead; see
  `composables/editorBuffer.js`.
*/
async function guardUnsavedEdits(to, from) {
  if (editorStore.ignoreRouteChange || to.path === from.path) {
    return true
  }
  return confirmDiscardUnsaved(t)
}

onBeforeRouteLeave(guardUnsavedEdits)
onBeforeRouteUpdate(guardUnsavedEdits)

/*
  Where the reader was, for Back to bring them to again -- see `helpers/scrollMemory.js`. Read as the
  route is left, which is before the next page is fetched and swapped in, so the column still holds
  the page being left.
*/
function rememberPageScroll() {
  const scroller = pageScroller.value?.$el
  if (scroller) {
    rememberScroll(scroller.scrollTop)
  }
}

onBeforeRouteLeave(rememberPageScroll)
onBeforeRouteUpdate(rememberPageScroll)

/*
  Reading the page is reading what the reader was told about it: its content as soon as it is on
  screen, its discussion once the Talk tab is open. This is what lets an email go out once and then
  stay quiet until it is read, without anybody having to visit the inbox. It writes nothing unless the
  page came with unread entries of that kind.
*/
watch(
  () => [pageStore.id, pageStore.unreadNotifications, activeView.value],
  () => {
    // -> An idea's discussion is on screen with it, so opening the idea is reading the discussion too
    notificationsStore.markSeen({
      inDiscussion: activeView.value === 'talk' || showInlineTalk.value
    })
  },
  { immediate: true }
)

/*
  A protected page asks for its password the moment it arrives: the reader followed a link to read it,
  and making them press a button first would only add a step. Keyed on the page rather than on the
  flag, so dismissing the prompt does not immediately reopen it -- the lock screen's own button is the
  way back in -- while walking to another protected page prompts again.

  Deliberately NOT `immediate`. This component is unmounted and remounted around any route outside the
  page view (a search, the profile, the admin area), and the store it reads is global: an immediate run
  fires against whatever page was on screen BEFORE that detour, so leaving a locked page for the search
  screen and coming back to an unprotected one prompted for the earlier page's password. Every real
  case still fires here: the flag is set from the reply, alongside the id of the page it came with, so
  walking from one protected page to another moves this source from one id to the other.
*/
watch(
  () => (pageStore.isLocked ? pageStore.id : null),
  (lockedPageId) => {
    if (lockedPageId) {
      promptUnlock()
    }
  }
)

/*
  A fragment that changes without the page doing so: a link inside the content, or the reader going
  back to one. The browser tries it natively and gets nowhere when the heading is inside a panel that
  is not open, so the same routine runs here — where the heading is revealed first.
*/
onMounted(() => {
  window.addEventListener('hashchange', onHashChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange)
})

function onHashChange() {
  // -> A fragment can ask for the discussion as well as for a heading, and one that asks for a
  //    heading while the discussion is open has to put the article back or there is nothing to
  //    scroll to: `v-show` leaves the hidden column with no layout, so the anchor is unreachable
  switchView(viewFromHash())
  /*
    Not awaited, and deliberately: this polls for its target rather than expecting it to be there
    (see `helpers/anchors.js`), so it is already written for a heading that arrives a few frames
    late -- which is exactly what a view that is mid-transition is.
  */
  scrollToAnchorWhenReady(window.location.hash)
}

/**
 * Move to another of the page's views, as a cross-fade.
 *
 * The same `withViewTransition` a page swap goes through, for the same reason: what changes here is
 * an article for a discussion or a list, and cutting between two screenfuls of text reads as a flash
 * where a fade reads as a turn. Cheap, too -- both views are already in hand, so the callback is one
 * assignment and none of the caveats about keeping it short are in play.
 *
 * The guard is what keeps a fade off a tab that is already open: the strip's arrow keys select as
 * they move, so holding one down would otherwise start a transition per keypress with nothing
 * changing in any of them.
 */
async function switchView(view) {
  if (view === state.view) {
    return
  }
  // -> Annotating is done over the article, so going anywhere else is the end of it -- asked first,
  //    since it throws away the passages that were picked
  if (state.annotating && view !== 'article') {
    if (!(await confirmStopAnnotating())) {
      return
    }
    state.annotating = false
  }
  return withViewTransition(() => {
    state.view = view
  })
}

/**
 * The view the current URL asks for.
 *
 * `#talk` opens the discussion instead of the article -- what a link to the talk page of an article
 * has to be able to say -- and so does `#comment-<id>`, the link to one comment in it that its Copy
 * Link button hands out (`PageComment.vue`), which is then scrolled to like any other anchor. Only
 * with a uuid after it, since a heading called "Comment Guidelines" is `#comment-guidelines`. `#links`
 * opens the list of what points here. Read from `window.location` rather than from the route, so that
 * it answers the same before the router has resolved anything and when the fragment is changed from
 * outside the app.
 *
 * A page with no such view to show simply stays on the article: `activeView` is what is drawn, so a
 * fragment naming a view this reader does not have is ignored rather than blanking the column.
 */
function viewFromHash() {
  const view = window.location.hash.slice(1)
  if (/^comment-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(view)) {
    return 'talk'
  }
  return view === 'talk' || view === 'links' ? view : 'article'
}

watch(
  () => route.path,
  async (newValue, oldValue) => {
    // -> Ignore route change (e.g. from page create route fix)
    if (editorStore.ignoreRouteChange) {
      editorStore.$patch({ ignoreRouteChange: false })
      return
    }

    // -> Enter Create Mode?
    if (newValue.startsWith('/_create')) {
      return openCreateRoute()
    }

    /*
      -> Enter Edit Mode?
      This is the only way into the editor: the Edit button navigates here rather than opening one
      where it stands, so a reload, a shared link and a press of the button all arrive by the same
      route -- and leaving is a navigation like any other.

      Wrapped, because it is now reached by a click and not only by a hand-typed URL. `pageEdit`
      throws for a page that is gone or that this reader may not open, and an unguarded throw left the
      loading overlay up for ever with no way back.
    */
    if (newValue.startsWith('/_edit')) {
      if (!route.params.pagePath) {
        return router.replace('/')
      }
      loading.show()
      try {
        await pageStore.pageEdit({
          path: route.params.pagePath,
          locale: route.query.locale,
          fromNavigate: true
        })
      } catch (err) {
        editorStore.closeEditor()
        // -> Not a failure: a base is edited on its own page, which is where this address is sent.
        //    `editorExitPath` and not the route's path, so that a page in another locale stays in it.
        if (err.message === 'ERR_PAGE_IS_BASE') {
          return router.replace(pageStore.editorExitPath)
        }
        if (err.message === 'ERR_PAGE_EDIT_LOCKED') {
          notify({
            type: 'negative',
            message: t('editor.editLocked'),
            caption: t('editor.editLockedHint')
          })
        } else {
          notify({ type: 'negative', message: t('editor.openFailed'), caption: err.message })
        }
        // -> Onto the page itself, which says what happened properly: not found, or the unauthorized
        //    screen with its offer to sign in as somebody else
        router.replace(`/${route.params.pagePath}`)
      } finally {
        loading.hide()
      }
      return
    }

    /*
      -> Moving to a non-page path? Ignore
      `isPagePath` and not a bare `/_` test: the sign-in form and `/a/<alias>` are the app's own
      screens at root paths that carry no underscore, and treating either as a page had this load one
      by the name of the route.
    */
    if (!isPagePath(newValue)) {
      return
    }

    /*
      -> Split the locale off the URL. A site that brackets its paths by locale addresses
         `notes/one` in French as `/fr/notes/one`, so the page to load is what sits below the prefix.
         No prefix means the site's primary locale, which is what the API assumes when none is given.
    */
    const localePath = splitLocalePath(newValue, siteStore.localePrefixes)
    // -> Decoded: a reload or a link click hands the path over percent-encoded, which would be hashed
    //    as the name of some other page
    const pagePath = decodeUrlPath(localePath?.path ?? newValue)
    const pageLocale = localePath?.locale

    /*
      The moment one page becomes the next, as a single change.

      Everything the reader can see is in here -- the scroll position, the title, the description, the
      breadcrumbs, the article -- because they used to arrive separately: the header would change over
      to the new page while the old article was still under it, and for a frame the screen was half of
      each. `withViewTransition` holds the screen still for the length of this function and cross-fades
      between what it looked like before and after.

      It is also why `scrollPageToTop` is in here rather than ahead of the request, where it used to
      be: on the far side of the fetch the jump is not visible at all, the outgoing page being a
      snapshot by then, so it no longer has to happen on the page being left.

      Not on the immediate run, which is this component mounting rather than the reader going
      anywhere: there is no page being left, and the screen behind this one is still the boot splash.

      A reader coming BACK to a page is put where they left it instead of at the top, once the new
      article is in the DOM to be scrolled -- still inside the transition, so what fades in is the
      place they return to. Asked now rather than at the swap, which is the far side of a fetch.
    */
    const isFirstRun = oldValue === undefined
    const recalled = recalledScroll()
    const swapTo = (apply) => {
      const update = async () => {
        scrollPageToTop()
        apply()
        if (recalled !== null) {
          await nextTick()
          const scroller = pageScroller.value?.$el
          if (scroller) {
            // -> Not awaited: it goes on correcting as blocks lengthen the page, long after the fade
            restoreScrollWhenReady(scroller, recalled)
          }
        }
      }
      return isFirstRun ? update() : withViewTransition(update)
    }

    /*
      Walking away from the editor closes it -- BEFORE the page is loaded rather than after.

      It used to sit below the load, inside the same `try`, so a destination that would not load left
      the editor standing: the reader got the not-found screen, or the welcome overlay, with an
      editor still active behind it and a page store describing something else entirely. Every
      failure of the load was also a failure to close.

      `closeEditor` and not a patch of `isActive`, because closing is more fields than that -- see the
      store. `mode` above all: left on `create`, it goes on claiming a page is being written long
      after the reader has moved on to reading one, and everything that asks gets the wrong answer --
      `pageSave` POSTs a new page instead of patching the one on screen, the header offers Create
      Page where Save Changes belongs, and Discard throws away a property edit as though it were an
      abandoned draft, putting the welcome screen over a wiki that has a home page.
    */
    if (editorStore.isActive) {
      editorStore.closeEditor()
    }

    // -> Load Page. The contents panel belongs to the page being left, so it goes with it
    state.tocPanelOpen = false
    // -> Picks the bar up from the router, which let go of it as this watcher was triggered
    const endProgress = pageProgress.start()
    try {
      await pageStore.pageLoad({ path: pagePath, locale: pageLocale, applyWith: swapTo })
      // -> Load Blocks. `?.` because a locked page draws its lock screen in place of the article, so
      //    there is no content element to scan -- and nothing in it to scan for.
      nextTick(async () => {
        for (const block of pageContents.value?.querySelectorAll(':not(:defined)') ?? []) {
          commonStore.loadBlocks([block.tagName.toLowerCase()])
        }
        /*
          Then the heading in the URL, if there is one. The browser tried it the moment it had the
          document, which was long before this render existed, so nothing happened — following a link
          to `#a-heading` left the reader at the top of the page. Done here rather than on mount
          because a route change within the app renders a new page the same way.

          Not on a return through the history, where the place the reader left wins -- as it does
          when the browser restores a document with a fragment in its URL.
        */
        // -> Nor on a base, which has no headings: a comment on a record is found by its own panel
        if (recalled === null && !isBase.value) {
          scrollToAnchorWhenReady(route.hash)
        }
      })
    } catch (err) {
      if (err.message === 'ERR_PAGE_NOT_FOUND') {
        if (pagePath === '/') {
          if (!userStore.authenticated) {
            router.push('/login')
          } else if (!userStore.can('write:pages')) {
            router.replace('/_error/unauthorized')
          } else {
            /*
              The home page that is missing is the one in the locale being viewed, and that is what
              the welcome screen's create button writes. This branch draws instead of calling
              `pageNotFound`, so it has to say so itself -- left standing, the previous page's locale
              sent an arrival at `/fr` off to write the ENGLISH home page, and the save came back 409.
            */
            pageStore.$patch({ locale: pageLocale || siteStore.locales.primary })
            siteStore.overlay = 'Welcome'
          }
        } else {
          // -> Not a notification over the page the reader came from: that page is still on screen
          //    behind it, at a URL that is not its own. The view draws the missing page instead.
          await pageStore.pageNotFound({ path: pagePath, locale: pageLocale, applyWith: swapTo })
          /*
            The one place the page permissions have to be asked for on their own: everywhere else they
            arrive with the page, and here there is no page to carry them — while the screen about to
            be drawn offers to create one, which is a permission question.
          */
          await userStore.fetchPagePermissions(pagePath, pageLocale)
        }
      } else if (err.message === 'ERR_PAGE_UNAUTHORIZED') {
        // -> `replace`, so the back button leaves the wiki the way it came rather than bouncing off
        //    the same refusal again
        router.replace('/_error/unauthorized')
      } else {
        notify({
          type: 'negative',
          message: err.message
        })
      }
    } finally {
      endProgress()
    }
  },
  { immediate: true }
)

// METHODS

/**
 * Follow a link inside the page's content without reloading the application.
 *
 * A rendered page is HTML, so its internal links are ordinary anchors: the browser would throw the
 * whole SPA away and build it again to show a page the router can swap in. `routableHref` decides
 * which ones are ours; anything it declines is left to the browser, including a click asking for a
 * new tab.
 */
/**
 * Back to the top of the article on arriving at another page.
 *
 * The article column scrolls, not the window -- the shell around it holds still -- so the router's own
 * `scrollBehavior` has nothing to do: it scrolls the document, which never moved. Left alone, a reader
 * following a link from halfway down one page arrives halfway down the next.
 *
 * Called before the content is swapped rather than after, so the jump happens on the page being left
 * instead of showing the new one at the old offset for a frame. A `#heading` in the URL still wins:
 * `scrollToAnchorWhenReady` runs once the render has settled, and travelling to it from the top is
 * what it is written to do.
 */
function scrollPageToTop() {
  pageScroller.value?.$el?.scrollTo({ top: 0, left: 0 })
}

/**
 * What a relation button links to, as props for `WBtn`.
 *
 * The buttons were rendered with neither, so a relation was decoration: it drew its label and caption
 * and swallowed the click. A target is stored as `PageRelationDialog` leaves it — a rooted path within
 * this wiki (`/guides/upgrading`) or a complete external address — so the two cases are told apart the
 * same way an in-content link is, by `routableHref`, and the router takes the ones that are ours
 * rather than reloading the app to reach them.
 *
 * Nothing at all for a relation with no target: the dialog only requires a label, and an `<a>` with an
 * empty href reloads the current page.
 *
 * @param rel A page relation
 * @returns `{ to }` for a page in this wiki, `{ href }` for an ordinary web address, `{}` for neither
 */
function relationLink(rel) {
  const target = rel.target?.trim()
  if (!target) {
    return {}
  }
  let url
  try {
    // -> Resolved against this origin, because a stored page target is a path rather than a URL and
    //    `routableHref` compares origins
    url = new URL(target, window.location.origin)
  } catch {
    return {}
  }
  const routed = routableHref({ href: url.toString() }, window.location)
  if (routed) {
    return { to: routed }
  }
  // -> An ordinary web link or nothing: a target is author-supplied, and `javascript:` in an href is
  //    script this page would run on click
  return /^https?:$/.test(url.protocol) ? { href: url.toString() } : {}
}

/** The matcher the article was last linked with, which also names the terms of links written by hand. */
let glossaryMatcher = null
let glossaryRun = 0

/**
 * Make the article's glossary links: draw the ones written by hand, then link the first occurrence of
 * every other term. Undone first, so that it can run again over the same render.
 */
async function applyGlossaryLinks() {
  const root = pageContents.value
  const run = ++glossaryRun
  glossaryCard.value?.hide()
  if (!root) {
    return
  }
  const unlinked = unlinkTerms(root)
  glossaryMatcher = null
  if (unlinked > 0) {
    state.contentRevision++
  }
  if (!glossaryReadable.value) {
    return
  }
  const written = markGlossaryLinks(root)
  if (!glossaryAutoLink.value) {
    return
  }
  const locale = pageStore.locale
  const terms = await glossaryStore.autoLinkTerms(locale)
  // -> Another page, another render or another answer arrived while this one was out
  if (run !== glossaryRun || root !== pageContents.value) {
    return
  }
  const matcher = buildMatcher(terms, locale)
  glossaryMatcher = matcher
  // -> A term linked by hand has had its one link on this page
  const linked = new Set(
    written
      .map((anchor) => termByName(matcher, glossaryLinkTarget(anchor)?.name)?.id)
      .filter(Boolean)
  )
  if (linkTerms(root, matcher, linked) > 0) {
    state.contentRevision++
  }
}

/** Which term a glossary link in the article is to, for its card. */
async function resolveGlossaryTermId(anchor) {
  if (anchor.dataset.termId) {
    return anchor.dataset.termId
  }
  const target = glossaryLinkTarget(anchor)
  if (!target) {
    return null
  }
  const locale = target.locale || pageStore.locale
  if (locale === pageStore.locale) {
    const known = termByName(glossaryMatcher, target.name)
    if (known) {
      return known.id
    }
  }
  return glossaryStore.lookup(locale, target.name)
}

/**
 * Follow a glossary link on this page -- from the article, or from the Read More of its card: the
 * term, in the overlay over it. Through the URL, as following the link would have gone, so that Back
 * puts it away again; the overlay host is what opens it (`MainOverlayDialog.vue`), by the same rule as
 * for a link arriving from outside.
 *
 * @param {{ name: string, locale: ?string }} target
 */
function openGlossaryLink({ name, locale }) {
  glossaryCard.value?.hide()
  router.push({
    path: route.path,
    query: withGlossary(route.query, { name, locale, pageLocale: pageStore.locale }),
    hash: route.hash
  })
}

function onContentClick(ev) {
  const intent = resolveContentClick(ev, window.location)
  if (!intent) {
    return
  }
  if (intent.kind === 'glossary') {
    ev.preventDefault()
    openGlossaryLink(intent)
    return
  }
  /*
    A heading on this same page: travelled to rather than jumped at, which is how the contents list
    and an arriving `#heading` already reach one. Only claimed once `scrollToAnchor` says it found
    somewhere to go -- it reveals a heading inside a closed tab first, and a fragment naming nothing
    in the render is left to the browser, as it was.

    The URL still follows, so the address bar can be copied and Back returns to the section before.
    `router.push` rather than assigning `location.hash`, which would jump the page as well -- and since
    a pushed hash sets no target element, marking where the reader landed is the helper's job (see
    `LANDED_CLASS`) rather than `:target`'s.
  */
  if (intent.kind === 'hash') {
    if (scrollToAnchor(intent.hash, { smooth: true })) {
      ev.preventDefault()
      router.push({ path: route.path, query: route.query, hash: intent.hash })
    }
    return
  }
  ev.preventDefault()
  router.push(intent.target)
}

function openTocPanel() {
  state.tocPanelOpen = true
}

function closeTocPanel() {
  state.tocPanelOpen = false
}

/* -> Out of the way first where the column is a panel over the view: the box is under it */
function startNewComment() {
  closeTocPanel()
  talkView.value?.startNewComment()
}

/** Over to the article, with the annotator open on it. */
async function startAnnotating() {
  closeTocPanel()
  await switchView('article')
  state.annotating = true
}

function stopAnnotating() {
  state.annotating = false
}

/** Whether the annotator may close, asking the reader first if it holds anything they wrote. */
async function confirmStopAnnotating() {
  return annotator.value ? annotator.value.confirmDiscard() : true
}

/** Posted: over to the discussion, down to the comment that was just added to it. */
async function onAnnotationsPosted(commentId) {
  state.annotating = false
  await switchView('talk')
  scrollToAnchorWhenReady(`#comment-${commentId}`)
}

/**
 * From an annotation in the discussion to its passage in the article: every annotation shown, as View
 * All Annotations would, and this one scrolled to with its note already open.
 *
 * Looked for again on the click rather than trusting the icon the Talk view drew, since the page may
 * have been re-rendered in between. A passage that cannot be found is said so, and the reader stays
 * where they are -- the article is not the answer to a passage that is no longer in it.
 */
async function locateAnnotation(annotation) {
  const range = pageContents.value
    ? locateAnchor(indexText(pageContents.value), annotation.anchor)
    : null
  if (!range) {
    notify({ type: 'warning', message: t('common.comments.annotationLost') })
    return
  }
  state.showAnnotations = true
  state.revealAnnotationId = annotation.id
  await switchView('article')
}

/** View All Annotations, over the article -- or Hide All Annotations, staying on the discussion. */
function toggleAllAnnotations() {
  if (state.showAnnotations) {
    state.showAnnotations = false
    return
  }
  closeTocPanel()
  state.showAnnotations = true
  switchView('article')
}

/**
 * An idea's status was changed from its head: the page has been loaded again, and the discussion under
 * it is brought up to date too -- then shown, at the comment the change was posted with if there was
 * one, since that is what the maintainer just said about it.
 */
async function onIdeaChanged({ comment }) {
  await inlineTalk.value?.reload()
  if (comment) {
    scrollToAnchorWhenReady(`#comment-${comment.id}`)
  }
}

/** From an annotation's note over the article to the comment it was posted in. */
async function viewComment(commentId) {
  await switchView('talk')
  scrollToAnchorWhenReady(`#comment-${commentId}`)
}

/**
 * Close the contents panel once the reader has picked something out of it.
 *
 * Delegated rather than bound per row: `PageToc` emits only `update:selected`, which does not fire again
 * when the heading already showing is picked a second time — so a click is the thing to listen for, not the
 * selection changing. Any anchor counts, which is what also covers a tag.
 */
function onSidebarClick(ev) {
  if (tocPanelIsOpen.value && ev.target?.closest?.('a')) {
    closeTocPanel()
  }
}

/** Asks for the page's password. Opened on arrival, and again from the lock screen's own button. */
function promptUnlock() {
  dialog({ component: PageUnlockDialog })
}

/**
 * Opens the editor that a `/_create` URL asks for.
 *
 * `/_create/<editor>` starts a blank page in that editor. `?path`, `?locale` and `?title` fill those
 * in, and `?template` starts the page from another one instead -- by id or by path, see
 * `pageStore.pageFromTemplate` -- in which case the editor comes from the template and may be left
 * out of the URL.
 *
 * A link naming a path that already has a page opens that page instead, which is what makes a
 * create link something an outside tool can hand out once per item: the second visit finds what
 * the first one saved.
 *
 * Every parameter is read only as a single string. A repeated one is an array, which no caller means
 * and none of these could use.
 */
async function openCreateRoute() {
  const query = (key) => (typeof route.query[key] === 'string' ? route.query[key] : undefined)
  const editor = route.params.editor
  const template = query('template')
  const args = {
    path: query('path'),
    /*
      Settled here rather than left to `pageCreate`, which falls back on the locale of whatever page
      the store holds: the existing page and the template are looked up in the locale the new page
      will be saved in, so the three cannot disagree. A link followed from a page keeps that page's
      locale, as a New Page button does; one opened cold has no page in the store, whose locale is
      then only its initial value, so it means the site's primary.
    */
    locale: query('locale') || (pageStore.id ? pageStore.locale : siteStore.locales.primary),
    title: query('title')
  }
  if (!editor && !template) {
    notify({
      type: 'negative',
      message: 'No editor specified!'
    })
    return router.replace('/')
  }
  loading.show()
  try {
    if (args.path) {
      const existing = await pageStore.pageExistsAt(args.path, args.locale)
      if (existing) {
        notify({ type: 'info', message: t('editor.pageAlreadyExists') })
        return router.replace(`${siteStore.localeUrlPrefix(existing.locale)}/${existing.path}`)
      }
    }
    if (template) {
      await pageStore.pageFromTemplate({ template, editor, ...args, fromNavigate: true })
    } else {
      await pageStore.pageCreate({ editor, ...args, fromNavigate: true })
    }
  } catch (err) {
    editorStore.closeEditor()
    notify({
      type: 'negative',
      message: template ? t('editor.template.failed') : t('editor.openFailed'),
      caption: templateErrorMessage(err, t, editor)
    })
    router.replace('/')
  } finally {
    loading.hide()
  }
}

/**
 * Opens the editor on the page that is not there, at the path that was asked for.
 *
 * The path comes from the store rather than from the route, because the route is where it goes: the
 * editor moves to `/_create/markdown` and the path travels in the page itself, which is the same way
 * every other New Page button works.
 */
async function createPage() {
  loading.show()
  await pageStore.pageCreate({ editor: 'markdown', path: pageStore.path })
  loading.hide()
}

/**
 * Rate the page, or withdraw the rating with 0 -- which is what clicking the star already given does.
 * The controls are held while the request is out, so a second click cannot race the first.
 */
async function rate(value) {
  state.ratingBusy = true
  try {
    await pageStore.pageRate(value)
  } catch (err) {
    notify({ type: 'negative', message: t('common.page.ratingFailed'), caption: err.message })
  } finally {
    state.ratingBusy = false
  }
}

/** A thumb pressed again takes it back, the way a star clicked again does. */
function rateThumb(value) {
  return rate(pageStore.viewerRating === value ? 0 : value)
}

/**
 * Back out of a path that has no page. `router.back()` alone lands on the wiki's own error screen for
 * a reader who arrived at this URL directly, having nothing to go back to, so that case goes home.
 */
function goBack() {
  if (window.history.state?.back) {
    router.back()
  } else {
    // -> This locale's home, not the primary locale's, which is all a bare `/` ever addresses
    router.push(siteStore.readerHomePath)
  }
}
</script>

<style lang="scss">
/*
  The Last Edited By link, set as a top-level entry in the contents above it (`.page-toc-item--d0`):
  its size and its ink. The ink is stated rather than inherited, since the column declares no text
  colour of its own and on the dark sidebar an inherited one came out black.
*/
.page-last-editor {
  display: inline-flex;
  align-items: center;
  color: $grey-9;
  text-decoration: none;

  @at-root .body--dark & {
    color: rgba(255, 255, 255, 0.87);
  }

  > span {
    font-size: 0.8125rem;
  }

  &:hover > span {
    text-decoration: underline;
  }
}

/*
  The Tags heading's edit toggle. `visibility` is transitioned alongside the opacity so it still fades
  BOTH ways: as a discrete property it flips at the end of the transition when going to hidden, and at
  the start when coming back, which is exactly the timing a fade wants.
*/
.tags-edit-btn {
  transition:
    opacity 0.2s var(--ease-standard),
    visibility 0.2s var(--ease-standard);

  &.is-hidden {
    visibility: hidden;
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tags-edit-btn {
    transition-duration: 0.01ms;
  }
}

/*
  The line above a blog post saying which blog it is in. Quiet and inline rather than a banner: it is
  context for the article below it, not an announcement about it -- and it sits in the same 1.5rem the
  site banner leaves between itself and the content.
*/
.page-blog-byline {
  display: inline-flex;
  align-items: center;
  margin-bottom: 1.25rem;
  font-size: 0.8rem;
  text-decoration: none;

  @at-root .body--light & {
    color: rgba(0, 0, 0, 0.55);
  }
  @at-root .body--dark & {
    color: rgba(255, 255, 255, 0.55);
  }
  &:hover {
    color: $primary;
  }
}
</style>
